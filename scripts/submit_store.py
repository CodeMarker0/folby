"""Update only the signed-in publisher's existing Folby Store product.

The package is built in a separate, unprivileged job. Never replace a Partner
Center draft, touch prices, or send Store credentials to the blob host.
"""
import argparse
import http.client
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET
import zipfile

from store import version_for_store

PRODUCT = '9N393DS4G9XK'
HOST = 'manage.devcenter.microsoft.com'
API = f'/v1.0/my/applications/{PRODUCT}'
ACCEPTED = {'PreProcessing', 'Certification', 'Release', 'PendingPublication', 'Publishing', 'Published'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def inspect_package(path, identity, version):
    require(identity['StoreId'] == PRODUCT, 'Unexpected Store ID')
    require(path.name == f'Folby_{version}_x64.msix', 'Unexpected package name')
    with zipfile.ZipFile(path) as archive:
        require(archive.testzip() is None, 'Damaged package')
        manifest = ET.fromstring(archive.read('AppxManifest.xml'))
        item = manifest.find('{*}Identity')
        require(item is not None and item.get('Version') == version_for_store(version)
                and item.get('ProcessorArchitecture') == 'x64'
                and item.get('Name') == identity['Name']
                and item.get('Publisher') == identity['Publisher']
                and manifest.findtext('.//{*}PublisherDisplayName') == identity['PublisherDisplayName']
                and manifest.findtext('.//{*}DisplayName') == 'Folby', 'Store identity or version mismatch')
        require('Folby.portable' not in archive.namelist()
                and b'studio.folby.writer.store' in archive.read('Folby.exe'),
                'Wrong distribution channel')


def request(host, method, path, data, headers):
    connection = http.client.HTTPSConnection(host, timeout=180)
    try:
        connection.request(method, path, body=data, headers=headers)
        response = connection.getresponse()
        body = response.read()
        # Do not log response bodies, authorization headers or signed upload URLs.
        require(200 <= response.status < 300, f'{method} to {host} returned HTTP {response.status}')
        return body
    finally:
        connection.close()


class Store:
    def __init__(self):
        # The Azure CLI was signed in using GitHub OIDC, without a stored password.
        self.token = subprocess.check_output([
            'az', 'account', 'get-access-token', '--resource', 'https://' + HOST,
            '--query', 'accessToken', '--output', 'tsv', '--only-show-errors',
        ], text=True).strip()
        require(self.token, 'No Store access token')

    def api(self, method, route, payload=None):
        headers = {'Authorization': 'Bearer ' + self.token, 'Content-Type': 'application/json'}
        data = None if payload is None else json.dumps(payload).encode()
        return json.loads(request(HOST, method, API + route, data, headers) or '{}')

    def upload(self, uri, package):
        target = urlsplit(uri)
        require(target.scheme == 'https' and target.hostname and
                re.fullmatch(r'[a-z0-9]+\.blob\.core\.windows\.net', target.netloc)
                and target.query and not target.fragment, 'Unexpected Store upload host')
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w') as archive:
            archive.write(package, package.name)
        request(target.netloc, 'PUT', target.path + '?' + target.query, buffer.getvalue(),
                {'x-ms-blob-type': 'BlockBlob', 'x-ms-version': '2022-11-02',
                 'Content-Type': 'application/zip'})


def submission_path(item):
    number = str(item['id'])
    require(re.fullmatch(r'[0-9]+', number), 'Invalid submission id')
    return '/submissions/' + number


def current_package(submission):
    packages = submission['applicationPackages']
    require(len(packages) == 1, 'Expected exactly one existing package. Review device targets.')
    old = packages[0]
    require(old['fileName'].lower().endswith('.msix') and old['architecture'].lower() == 'x64'
            and old['fileStatus'] == 'Uploaded' and re.fullmatch(r'\d+\.\d+\.\d+\.\d+', old['version']),
            'Unexpected previous package. Check the current Store submission.')
    return old


def update(store, package, identity, version, submit=False, pause=time.sleep):
    inspect_package(package, identity, version)
    app = store.api('GET', '')
    require(app['id'] == PRODUCT and app['packageIdentityName'] == identity['Name']
            and app['publisherName'] == identity['Publisher'], 'Partner Center identity mismatch')
    live = app.get('lastPublishedApplicationSubmission')
    require(live, 'Wait for the first Store publication before sending updates')
    published = store.api('GET', submission_path(live))
    old = current_package(published)
    target = version_for_store(version)
    number = lambda v: tuple(int(n) for n in v.split('.'))
    if number(old['version']) == number(target):
        return 'Already published'
    require(number(old['version']) < number(target), 'Refusing a downgrade')
    require(not app.get('pendingApplicationSubmission'),
            'A submission already exists. Leave the draft or review intact and retry later.')
    if not submit:
        return 'Validated against Partner Center without creating a submission'

    draft = store.api('POST', '/submissions')
    route = submission_path(draft)
    print(f'Store submission {draft["id"]} created for {target}', flush=True)
    prior = current_package(draft)
    require(prior['version'] == old['version'] and prior['fileName'] == old['fileName'],
            'Live package changed during submission')
    require(draft.get('targetPublishMode') == 'Immediate', 'Review the release schedule in Partner Center')
    prior['fileStatus'] = 'PendingDelete'
    draft['applicationPackages'].append({
        'fileName': package.name, 'fileStatus': 'PendingUpload',
        'minimumDirectXVersion': prior.get('minimumDirectXVersion') or 'None',
        'minimumSystemRam': prior.get('minimumSystemRam') or 'None',
    })
    store.api('PUT', route, draft)
    store.upload(draft['fileUploadUrl'], package)
    store.api('POST', route + '/commit')
    for _ in range(60):
        status = store.api('GET', route + '/status')['status']
        if status in ACCEPTED:
            return 'Submitted to Microsoft Store. Status: ' + status
        require(status in ('PendingCommit', 'CommitStarted'),
                'Store submission did not advance. Check certification details in Partner Center.')
        pause(10)
    raise RuntimeError('Commit still pending. Check Partner Center before retrying.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('version')
    parser.add_argument('--submit', action='store_true')
    parser.add_argument('--offline', action='store_true')
    options = parser.parse_args()
    try:
        identity = json.loads(os.environ['FOLBY_STORE_IDENTITY'])
        if options.offline:
            require(not options.submit, 'Offline checks cannot submit a package')
            inspect_package(options.package, identity, options.version)
            print('Store package validated offline')
        else:
            print(update(Store(), options.package, identity, options.version, options.submit))
    except (ValueError, RuntimeError) as error:
        sys.exit(str(error))
    except Exception as error:
        sys.exit(f'{type(error).__name__} during Store submission. Check Partner Center before retrying.')

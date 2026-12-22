"""Offline Partner Center simulation. No accounts, tokens, or real network."""
import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from store import manifest
from submit_store import PRODUCT, Store, inspect_package, update

IDENTITY = {'Name': 'Test.Folby', 'Publisher': 'CN=Test', 'PublisherDisplayName': 'Test',
            'StoreId': PRODUCT}


class Partner:
    def __init__(self):
        self.calls = []
        self.app = {'id': PRODUCT, 'packageIdentityName': IDENTITY['Name'],
                    'publisherName': IDENTITY['Publisher'],
                    'lastPublishedApplicationSubmission': {'id': '1'}}
        self.live = {'id': '1', 'targetPublishMode': 'Immediate',
                     'applicationPackages': [{'fileName': 'previous.msix', 'version': '1.1.6.0',
                                              'architecture': 'X64', 'fileStatus': 'Uploaded'}],
                     'listings': {'fr-fr': {'description': 'François'}},
                     'pricing': {'priceId': 'Free'}}
        self.statuses = iter(['CommitStarted', 'PreProcessing'])

    def api(self, method, path, payload=None):
        self.calls.append((method, path))
        if method == 'GET':
            if not path:
                return self.app
            if path == '/submissions/1':
                return self.live
            if path == '/submissions/2/status':
                return dict(status=next(self.statuses))
        if (method, path) == ('POST', '/submissions'):
            return dict(copy.deepcopy(self.live), id='2', fileUploadUrl='mock')
        if (method, path) == ('PUT', '/submissions/2'):
            self.sent = payload
            return {}
        if (method, path) == ('POST', '/submissions/2/commit'):
            return dict(status='CommitStarted')
        raise AssertionError('Unexpected request')

    def upload(self, url, path):
        self.calls.append(('upload', url))


class SubmissionTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.package = Path(directory.name) / 'Folby_1.1.7_x64.msix'
        with zipfile.ZipFile(self.package, 'w') as archive:
            archive.writestr('AppxManifest.xml', manifest(IDENTITY, '1.1.7'))
            archive.writestr('Folby.exe', b'studio.folby.writer.store')
        self.client = Partner()

    def execute(self, submit=True):
        return update(self.client, self.package, IDENTITY, '1.1.7', submit, pause=lambda _: None)

    def test_replace_package_without_replacing_listings_or_price(self):
        self.assertIn('PreProcessing', self.execute())
        self.assertEqual([method for method, _ in self.client.calls],
                         ['GET', 'GET', 'POST', 'PUT', 'upload', 'POST', 'GET', 'GET'])
        for field in ('listings', 'pricing', 'targetPublishMode'):
            self.assertEqual(self.client.sent[field], self.client.live[field])
        old, new = self.client.sent['applicationPackages']
        self.assertEqual((old['fileStatus'], new['fileStatus']), ('PendingDelete', 'PendingUpload'))
        self.assertEqual(new['fileName'], self.package.name)
        self.assertEqual(self.client.live['applicationPackages'][0]['fileStatus'], 'Uploaded')

    def test_preflight_and_repeat_are_read_only(self):
        self.assertIn('without creating', self.execute(False))
        self.client.live['applicationPackages'][0]['version'] = '1.1.7.0'
        self.assertEqual(self.execute(), 'Already published')
        self.assertTrue(all(method == 'GET' for method, _ in self.client.calls))

    def test_pending_manual_draft_or_review_is_not_touched(self):
        self.client.app['pendingApplicationSubmission'] = {'id': '99'}
        with self.assertRaisesRegex(ValueError, 'already exists'):
            self.execute()
        self.assertTrue(all(method == 'GET' for method, _ in self.client.calls))

    def test_unknown_product_or_first_publication(self):
        for change in [dict(id='different'), dict(publisherName='CN=Wrong'),
                       dict(lastPublishedApplicationSubmission=None)]:
            with self.subTest(change=change):
                self.client = Partner()
                self.client.app.update(change)
                with self.assertRaises(ValueError):
                    self.execute()
                self.assertEqual(self.client.calls, [('GET', '')])

    def test_downgrade_and_unexpected_package_sets(self):
        for change in [dict(version='1.1.8.0'), dict(architecture='arm64'), dict(fileStatus='PendingDelete')]:
            with self.subTest(change=change):
                self.client = Partner()
                self.client.live['applicationPackages'][0].update(change)
                with self.assertRaises(ValueError):
                    self.execute()
                self.assertTrue(all(method == 'GET' for method, _ in self.client.calls))
        self.client.live['applicationPackages'].append({})
        with self.assertRaisesRegex(ValueError, 'exactly one'):
            self.execute()

    def test_tampered_metadata_or_unstable_version(self):
        for key in IDENTITY:
            with self.subTest(key=key), self.assertRaises(ValueError):
                inspect_package(self.package, dict(IDENTITY, **{key: 'wrong'}), '1.1.7')
        for version in ['1.1.7-beta.2', '1.1.8']:
            with self.assertRaises(ValueError):
                inspect_package(self.package, IDENTITY, version)

    def test_blob_request_does_not_receive_store_token(self):
        with patch('submit_store.request') as send:
            Store.upload(None, 'https://store1.blob.core.windows.net/path?sig=example', self.package)
            headers = send.call_args.args[-1]
            self.assertNotIn('Authorization', headers)
            self.assertEqual(headers['x-ms-blob-type'], 'BlockBlob')
            for url in ['https://example.com/a?x=y', 'http://test.blob.core.windows.net/a?sig=1',
                        'https://test.blob.core.windows.net@example.org/a?sig=1']:
                with self.assertRaises(ValueError):
                    Store.upload(None, url, self.package)
            send.assert_called_once()

    def test_no_commit_after_upload_error(self):
        with patch.object(self.client, 'upload', side_effect=OSError('offline')):
            with self.assertRaises(OSError):
                self.execute()
        self.assertNotIn(('POST', '/submissions/2/commit'), self.client.calls)

    def test_failed_commit_is_reported(self):
        self.client.statuses = iter(['CommitFailed'])
        with self.assertRaisesRegex(ValueError, 'did not advance'):
            self.execute()


if __name__ == '__main__':
    unittest.main()

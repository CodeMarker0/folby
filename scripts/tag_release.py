"""Prepare versioned builds and assemble the signed Folby release channel."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REPO = 'CodeMarker0/folby'
ASSETS = {
    'windows-x86_64': 'x64-setup.exe',
    'windows-aarch64': 'arm64-setup.exe',
    'linux-x86_64': 'amd64.deb',
    'darwin-x86_64': 'universal.app.tar.gz',
    'darwin-aarch64': 'universal.app.tar.gz',
}
EXTRA = ('universal.dmg', 'x64-portable.zip', 'arm64-portable.zip', 'source.zip',
         'handbook.html', 'guide_en.html', 'guide_ja.html')


def release_version(tag):
    part = r'(?:0|[1-9][0-9]{0,4})'
    match = re.fullmatch(rf'v?({part}\.{part}\.{part})(-(?:alpha|beta|rc)\.{part})?', tag)
    if not match or any(int(n) > 65535 for n in match[1].split('.')):
        raise ValueError('Use a release tag such as v1.2.3 or 1.2.3')
    return tag.removeprefix('v')


def config(root):
    return json.loads((root/'src-tauri/tauri.conf.json').read_text('utf-8'))


def prepare(root, version):
    """Stamp a disposable checkout. The source archive remains the exact tagged tree."""
    old = config(root)['version']
    release_version(old)
    if old == version:
        return
    files = {}
    for name in ('package.json', 'package-lock.json', 'src-tauri/tauri.conf.json',
                 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'THIRD_PARTY_NOTICES.txt',
                 'docs/GUIDE.md', 'docs/GUIDE.en.md', 'docs/GUIDE.ja.md', 'docs/LINUX.md'):
        path = root/name
        text = path.read_text('utf-8')
        if name.endswith('.json'):
            value = json.loads(text)
            if value['version'] != old:
                raise ValueError(f'Out of sync: {name}')
            before, after = f'"version": "{old}"', f'"version": "{version}"'
            if name == 'package-lock.json':
                if value['packages']['']['version'] != old:
                    raise ValueError('Stale npm lock')
                text = text.replace('      ' + before, '      ' + after, 1)
            text = text.replace('  ' + before, '  ' + after, 1)
            stamped = json.loads(text)
            if stamped['version'] != version or (
                    name == 'package-lock.json' and stamped['packages']['']['version'] != version):
                raise ValueError('Version not stamped')
        elif name.endswith(('Cargo.lock', 'Cargo.toml')):
            package = 'name = "folby"\nversion = "'
            text = text.replace(package + old + '"', package + version + '"', 1)
        elif name.startswith('docs/'):
            text = text.replace(f'Folby_{old}_', f'Folby_{version}_')
        else:
            text = text.replace(f'Folby {old} ', f'Folby {version} ', 1)
        if text == path.read_text('utf-8'):
            raise ValueError(f'No version in {name}')
        files[path] = text
    for path, text in files.items():
        path.write_bytes(text.encode('utf-8'))


def inventory(directory, version):
    prefix = f'Folby_{version}_'
    expected = {prefix + suffix for suffix in (*ASSETS.values(), *EXTRA)}
    if {f.name for f in directory.iterdir()} != expected:
        raise ValueError('Unexpected or missing release artifacts')
    for name in expected:
        path = directory/name
        if path.is_symlink() or not path.is_file() or not path.stat().st_size:
            raise ValueError(f'Invalid artifact {name}')
    return prefix


def sign(path, version, public_key):
    cli = ROOT/'node_modules/.bin/tauri'
    # Only the signer receives the secret. Never pass a private key on argv.
    subprocess.run([cli, 'signer', 'sign', '--app-version', version, path],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    signature = Path(str(path) + '.sig').read_text('ascii').strip()
    decoded = base64.b64decode(signature, validate=True)
    if f'version:{version}'.encode() not in decoded.splitlines()[2].split(b'\t'):
        raise ValueError('Missing signed version')
    with tempfile.TemporaryDirectory() as tmp:
        key, sig = Path(tmp)/'public', Path(tmp)/'signature'
        key.write_bytes(base64.b64decode(public_key, validate=True))
        sig.write_bytes(decoded)
        subprocess.run(['minisign', '-Vm', path, '-p', key, '-x', sig, '-q'],
                       check=True, env={'PATH': os.environ['PATH']})
    return signature


def assemble(directory, tag, signer=sign):
    version = release_version(tag)
    prefix = inventory(directory, version)
    public_key = config(ROOT)['plugins']['updater']['pubkey']
    signatures = {}
    platforms = {}
    for platform, suffix in ASSETS.items():
        name = prefix + suffix
        if name not in signatures:
            signatures[name] = signer(directory/name, version, public_key)
        platforms[platform] = {
            'url': f'https://github.com/{REPO}/releases/download/{tag}/{name}',
            'signature': signatures[name],
        }
    manifest = {'version': version, 'platforms': platforms}
    (directory/'latest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    lines = [hashlib.sha256(p.read_bytes()).hexdigest() + '  ' + p.name
             for p in sorted(directory.iterdir())]
    (directory/'SHA256SUMS.txt').write_text('\n'.join(lines) + '\n', encoding='ascii')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('prepare', 'assemble', 'version'))
    parser.add_argument('tag')
    parser.add_argument('--directory', type=Path, default=ROOT/'delivery')
    args = parser.parse_args()
    version = release_version(args.tag)
    if args.command == 'prepare':
        prepare(ROOT, version)
    if args.command == 'assemble':
        if not os.environ.get('TAURI_SIGNING_PRIVATE_KEY'):
            raise SystemExit('Missing TAURI_SIGNING_PRIVATE_KEY')
        assemble(args.directory, args.tag)
    print(version)

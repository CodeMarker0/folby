"""Read a local release candidate without installing, extracting or publishing."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import subprocess
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def require(value, explanation):
    if not value:
        raise ValueError(explanation)


def digest(path):
    with path.open('rb') as stream:
        h = hashlib.sha256()
        for block in iter(lambda: stream.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def archive_files(archive):
    by_name = {}
    folded = set()
    bad = {'.git', 'node_modules', '.dev', 'target', 'QiyeData', 'profile'}
    for member in archive.infolist():
        name = member.filename.replace('\\', '/')
        path = PurePosixPath(name)
        require(not path.is_absolute() and ':' not in name
                and '..' not in path.parts and not bad.intersection(path.parts),
                f'Unexpected path {name}')
        require(name.casefold() not in folded, f'Duplicate {name}')
        require((member.external_attr >> 28) != 10, f'Symbolic link {name}')
        folded.add(name.casefold())
        if not member.is_dir():
            by_name[name] = member
    require(archive.testzip() is None, 'Corrupt ZIP member')
    return by_name


def deb_parts(data):
    """Read the short fixed names emitted by scripts/linux/build.py."""
    require(data.startswith(b'!<arch>\n'), 'Debian header')
    pos = 8
    parts = {}
    while pos < len(data):
        header = data[pos:pos + 60]
        require(len(header) == 60 and header.endswith(b'\x60\n'), 'Truncated ar header')
        name = header[:16].decode('ascii').rstrip(' /')
        size = int(header[48:58])
        pos += 60
        require(0 <= size <= len(data) - pos and name not in parts, f'Invalid ar member {name}')
        parts[name] = data[pos:pos + size]
        pos += size + size % 2
    require(pos == len(data) and list(parts) == ['debian-binary', 'control.tar.xz', 'data.tar.xz']
            and parts['debian-binary'] == b'2.0\n', 'Expected a Debian 2.0 xz package')
    return parts


def deb_files(payload):
    files = {}
    with tarfile.open(fileobj=io.BytesIO(payload), mode='r:xz') as archive:
        for entry in archive:
            path = PurePosixPath(entry.name)
            require(not path.is_absolute() and '..' not in path.parts and '\\' not in entry.name
                    and entry.uid == entry.gid == 0, f'Unexpected package entry {path}')
            if entry.isdir():
                continue
            name = str(path)
            require(entry.isfile() and name not in files, f'Invalid package file {name}')
            files[name] = (entry.mode, archive.extractfile(entry).read())
    return files


def verify_deb(path, brand, version):
    parts = deb_parts(path.read_bytes())
    admin = deb_files(parts['control.tar.xz'])
    require(set(admin) == {'control', 'md5sums'}, 'Unexpected package control files')
    control = admin['control'][1].decode('utf-8').splitlines()
    expected = ['Package: qiye', 'Architecture: amd64', 'Version: ' + version,
                'Description: ' + brand + ' desktop Markdown editor']
    require(all(field in control for field in expected), 'Wrong Debian version, title or arch')
    files = deb_files(parts['data.tar.xz'])
    mode, exe = files['usr/bin/qiye']
    require(mode == 0o755 and exe.startswith(b'\x7fELF\x02\x01') and exe[18:20] == b'\x3e\x00',
            'Expected an executable Linux x86-64 ELF')
    desktop = files['usr/share/applications/qiye.desktop'][1].decode('utf-8').splitlines()
    require('Exec=qiye %F' in desktop and 'Name=' + brand in desktop, 'Wrong desktop launcher')
    require(files['usr/share/doc/qiye/THIRD_PARTY_NOTICES.txt'][1]
            == (ROOT / 'THIRD_PARTY_NOTICES.txt').read_bytes(), 'Stale Linux notices')
    require('usr/share/doc/qiye/LINUX.md' in files, 'Missing Linux notes')
    require(files['usr/share/doc/qiye/LICENSE'][1] == (ROOT/'LICENSE').read_bytes(),
            'Missing or stale Linux license')
    # Compare all regular files to the list that dpkg --verify uses locally.
    manifest = ''.join(
        f'{hashlib.md5(files[name][1], usedforsecurity=False).hexdigest()}  {name}\n'
        for name in sorted(files))
    require(manifest.encode() == admin['md5sums'][1], 'Debian payload differs from dpkg manifest')
    print('Verified Debian metadata and', len(files), 'payload files')


def compare_source(archive, entries, prefix):
    # File names and a Git commit comment alone cannot detect an edited
    # source file. Use Git itself to apply the archive's line ending rules.
    reference = subprocess.check_output(
        ['git', 'archive', '--format=tar', 'HEAD'], cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(reference), mode='r:') as tree:
        for member in tree:
            if member.isfile():
                name = prefix + member.name
                require(archive.read(entries[name]) == tree.extractfile(member).read(),
                        f'Source differs from HEAD at {member.name}')


def verify(out):
    config = json.loads((ROOT / 'src-tauri/tauri.conf.json').read_text(encoding='utf-8'))
    brand, version = config['productName'], config['version']
    prefix = f'{brand}_{version}_'
    required = {'source.zip', 'x64-portable.zip', 'x64-setup.exe',
                'handbook.html', 'guide_en.html', 'guide_ja.html'}
    hashes = {}
    for line in (out / 'SHA256SUMS.txt').read_text(encoding='ascii').splitlines():
        expected, name = line.split('  ', 1)
        require(name.startswith(prefix) and Path(name).name == name and '/' not in name
                and '\\' not in name and name not in hashes, f'Unexpected name {name}')
        item = out / name
        require(item.is_file() and not item.is_symlink() and digest(item) == expected, name)
        hashes[name] = expected
    require(all(prefix + suffix in hashes for suffix in required), 'Missing delivery file')
    require(not {p.name for p in out.glob(prefix + '*')}.difference(hashes),
            'Release file missing a checksum')
    require((out / (prefix+'x64-setup.exe')).read_bytes().startswith(b'MZ'), 'Installer header')
    if prefix + 'amd64.deb' in hashes:
        verify_deb(out / (prefix+'amd64.deb'), brand, version)
    for name in hashes:
        if name.endswith('.html'):
            text = (out/name).read_text(encoding='utf-8').lower()
            require('<!doctype html>' in text and 'content-security-policy' in text
                    and '<script' not in text and '<iframe' not in text,
                    f'Expected a self-contained script-free document in {name}')
    release = ROOT / 'src-tauri/target/release'
    setup = prefix + 'x64-setup.exe'
    require(digest(release/'bundle/nsis'/setup) == hashes[setup], 'Stale Windows installer')
    with zipfile.ZipFile(out/(prefix+'x64-portable.zip')) as z:
        entries = archive_files(z)
        sources = {
            brand+'.exe': release/(brand+'.exe'),
            'LICENSE': ROOT/'LICENSE',
            'THIRD_PARTY_NOTICES.txt': ROOT/'THIRD_PARTY_NOTICES.txt',
            'README.txt': ROOT/'docs/PORTABLE.txt',
            'docs/Handbook_zh-CN.html': out/(prefix+'handbook.html'),
            'docs/Guide_en.html': out/(prefix+'guide_en.html'),
            'docs/Guide_ja.html': out/(prefix+'guide_ja.html'),
        }
        if (release/'WebView2Loader.dll').exists():
            sources['WebView2Loader.dll'] = release/'WebView2Loader.dll'
        expected = set(sources) | {brand+'.portable'}
        require(set(entries) == expected, f'Unexpected portable files {set(entries) ^ expected}')
        require(entries[brand+'.portable'].file_size == 0, 'Portable mode marker')
        for name, source in sources.items():
            require(z.read(entries[name]) == source.read_bytes(), f'Stale portable file {name}')
    with zipfile.ZipFile(out/(prefix+'source.zip')) as z:
        entries = archive_files(z)
        root = f'{brand}-{version}/'
        tree = subprocess.check_output(
            ['git', 'ls-tree', '-rz', '--name-only', 'HEAD'], cwd=ROOT).decode('utf-8')
        tracked = {root + p for p in tree.split('\0') if p}
        require(set(entries) == tracked, f'Archive differs from Git tree {set(entries) ^ tracked}')
        commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT).strip()
        require(z.comment == commit, 'Source archive commit differs from HEAD')
        compare_source(z, entries, root)
        for name in ['package-lock.json', 'src-tauri/Cargo.lock', 'src-tauri/tauri.conf.json',
                     'examples/插图/湖上.webp','src/main.ts','docs/TESTING.md','LICENSE']:
            require(root + name in entries, f'Missing {name}')
        print('Verified source', commit.decode(), len(entries), 'files')
    print('Verified', len(hashes), 'SHA-256 digests, ZIP CRCs and packaged binaries')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path, nargs='?', default=ROOT / 'release')
    verify(parser.parse_args().directory.resolve())

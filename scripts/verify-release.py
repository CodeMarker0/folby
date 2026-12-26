"""Read a local release candidate without installing, extracting or publishing."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import lzma
import platform
import zlib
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
    bad = {'.git', 'node_modules', '.dev', 'target', 'FolbyData', 'profile'}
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
    expected = ['Package: folby', 'Architecture: amd64', 'Version: ' + version.replace('-', '~', 1),
                'Description: ' + brand + ' desktop Markdown editor']
    require(all(field in control for field in expected), 'Wrong Debian version, title or arch')
    files = deb_files(parts['data.tar.xz'])
    mode, exe = files['usr/bin/folby']
    require(mode == 0o755 and exe.startswith(b'\x7fELF\x02\x01') and exe[18:20] == b'\x3e\x00',
            'Expected an executable Linux x86-64 ELF')
    desktop = files['usr/share/applications/folby.desktop'][1].decode('utf-8').splitlines()
    require('Exec=folby %F' in desktop and 'Name=' + brand in desktop, 'Wrong desktop launcher')
    require(files['usr/share/doc/folby/THIRD_PARTY_NOTICES.txt'][1]
            == (ROOT / 'THIRD_PARTY_NOTICES.txt').read_bytes(), 'Stale Linux notices')
    require(files['usr/share/doc/folby/LINUX.md'][1] == (ROOT/'docs/LINUX.md').read_bytes(),
            'Missing or stale Linux notes')
    require(files['usr/share/doc/folby/LICENSE'][1] == (ROOT/'LICENSE').read_bytes(),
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


def verify_machine(image, arch):
    """NSIS uses a bootstrapper. Check the PE32+ application and loader it carries."""
    machines = {'x64': 0x8664, 'arm64': 0xaa64}
    offset = int.from_bytes(image[60:64], 'little')
    require(image.startswith(b'MZ') and offset >= 64 and offset + 26 <= len(image)
            and image[offset:offset+4] == b'PE\0\0'
            and image[offset+24:offset+26] == b'\x0b\x02'
            and int.from_bytes(image[offset+4:offset+6], 'little') == machines[arch],
            f'Expected Windows {arch} PE32+ binary')


def nsis_blocks(raw):
    """Read the solid LZMA layout produced by our Tauri/NSIS build."""
    def number(buf, at):
        return int.from_bytes(buf[at:at+4], 'little')

    offset = raw.find(b'\xef\xbe\xad\xdeNullsoftInst') - 4
    require(raw.startswith(b'MZ') and offset >= 512 and offset % 512 == 0, 'NSIS header')
    end = offset + number(raw, offset+24)
    start = offset + 28
    require(start + 9 < end <= len(raw), 'Truncated NSIS payload')
    require(zlib.crc32(raw[512:end-4]) == number(raw, end-4), 'NSIS CRC mismatch')
    dictionary = number(raw, start+1)
    require(raw[start] == 0x5d and 4096 <= dictionary <= 64 << 20, 'Unexpected NSIS compression')
    decoder = lzma.LZMADecompressor(format=lzma.FORMAT_RAW, filters=[
        {'id': lzma.FILTER_LZMA1, 'dict_size': dictionary}])
    unpacked = decoder.decompress(raw[start+5:end-4], max_length=128 << 20)
    require(decoder.eof and number(unpacked, 0) == number(raw, offset+20), 'Invalid NSIS stream')
    pos = 0
    blocks = []
    while pos < len(unpacked):
        size = number(unpacked, pos)
        pos += 4
        require(0 < size <= len(unpacked) - pos and len(blocks) < 1024, 'Invalid NSIS block')
        blocks.append(unpacked[pos:pos+size])
        pos += size
    return blocks[1:]


def verify_nsis(raw, portable, resources):
    blocks = nsis_blocks(raw)
    marker = b'__TAURI_BUNDLE_TYPE_VAR_UNK'
    installed = b'__TAURI_BUNDLE_TYPE_VAR_NSS'
    require(portable.count(marker) == 1, 'Unexpected portable bundle marker')
    apps = [block for block in blocks if block.startswith(b'MZ') and installed in block]
    require(len(apps) == 1, 'Expected one NSIS application')
    expected = portable.replace(marker, installed)
    if apps[0] != expected:
        # Signing occurs after the marker is stamped. Independently signed
        # images differ in PE checksum, certificate table entry and signature.
        # Compare the complete program bytes. Windows verifies both signatures
        # and the publisher separately in windows-install-test.ps1.
        def signed_parts(image):
            pe = int.from_bytes(image[60:64], 'little')
            opt = pe + 24
            cert = opt + 112 + 4 * 8
            require(image[pe:pe+4] == b'PE\0\0' and image[opt:opt+2] == b'\x0b\x02',
                    'Expected signed PE32+ executable')
            start = int.from_bytes(image[cert:cert+4], 'little')
            size = int.from_bytes(image[cert+4:cert+8], 'little')
            require(cert + 8 < start and size > 8 and start + size == len(image),
                    'Invalid certificate table')
            return image[:opt+64], image[opt+68:cert], image[cert+8:start]

        require(signed_parts(expected) == signed_parts(apps[0]), 'Stale signed NSIS application')
    for name, data in resources.items():
        require(blocks.count(data) == 1, f'Stale NSIS resource {name}')


def verify(out, arch):
    config = json.loads((ROOT / 'src-tauri/tauri.conf.json').read_text(encoding='utf-8'))
    brand, version = config['productName'], config['version']
    prefix = f'{brand}_{version}_'
    setup = prefix+arch+'-setup.exe'
    required = {'source.zip', arch+'-portable.zip', arch+'-setup.exe',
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
    require((out / setup).read_bytes().startswith(b'MZ'), 'Installer header')
    if prefix + 'amd64.deb' in hashes:
        verify_deb(out / (prefix+'amd64.deb'), brand, version)
    for name in hashes:
        if name.endswith('.html'):
            text = (out/name).read_text(encoding='utf-8').lower()
            require('<!doctype html>' in text and 'content-security-policy' in text
                    and '<script' not in text and '<iframe' not in text,
                    f'Expected a self-contained script-free document in {name}')
    release = ROOT / 'src-tauri/target/release'
    require(digest(release/'bundle/nsis'/setup) == hashes[setup], 'Stale Windows installer')
    with zipfile.ZipFile(out/(prefix+arch+'-portable.zip')) as z:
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
        for name in (brand+'.exe', 'WebView2Loader.dll'):
            if name in sources:
                verify_machine(sources[name].read_bytes(), arch)
        print('Verified Windows architecture', arch)
        verify_nsis((out/setup).read_bytes(), sources[brand+'.exe'].read_bytes(),
                    {name: path.read_bytes() for name, path in sources.items()
                     if name in ('LICENSE', 'THIRD_PARTY_NOTICES.txt', 'WebView2Loader.dll')})
        print('Verified NSIS CRC, application payload, loader and license texts')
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
    parser.add_argument('--arch', choices=['x64', 'arm64'],
                        default='arm64' if platform.machine().lower() in ('arm64', 'aarch64') else 'x64')
    args = parser.parse_args()
    verify(args.directory.resolve(), args.arch)

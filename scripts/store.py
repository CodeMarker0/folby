"""Build an x64 MSIX for Partner Center using the Windows SDK."""
import argparse
import json
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / 'src-tauri/tauri.store.conf.json'
LANGUAGES = {
    'en-US': 'Markdown editor',
    'zh-CN': 'Markdown 编辑器',
    'zh-TW': 'Markdown 編輯器',
    'ja-JP': 'Markdown エディター',
    'ko-KR': 'Markdown 편집기',
    'de-DE': 'Markdown-Editor',
    'es-ES': 'Editor de Markdown',
    'fr-FR': 'Éditeur Markdown',
    'pt-BR': 'Editor de Markdown',
    'ru-RU': 'Редактор Markdown',
}


def version_for_store(version):
    if (not re.fullmatch(r'[1-9]\d{0,4}(?:\.(?:0|[1-9]\d{0,4})){2}', version)
            or any(int(n) > 65535 for n in version.split('.'))):
        raise ValueError('Expected a stable release with three numeric components')
    return version + '.0'


def manifest(identity, version):
    name, publisher, display = (identity[k] for k in ('Name', 'Publisher', 'PublisherDisplayName'))
    if (not re.fullmatch('[A-Za-z0-9.-]{3,50}', name)
            or not publisher.startswith('CN=') or not display.strip()):
        raise ValueError('Check Product identity in Partner Center')
    languages = ''.join(f'<Resource Language="{tag}" />' for tag in LANGUAGES)
    types = ''.join(f'<uap:FileType>.{ext}</uap:FileType>'
                    for ext in ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx'])
    return fr'''<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
 xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
 xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
 IgnorableNamespaces="uap rescap">
 <Identity Name={quoteattr(name)} Publisher={quoteattr(publisher)}
   Version="{version_for_store(version)}" ProcessorArchitecture="x64" />
 <Properties>
   <DisplayName>Folby</DisplayName>
   <PublisherDisplayName>{escape(display)}</PublisherDisplayName>
   <Logo>Assets\Store.png</Logo>
 </Properties>
 <Dependencies>
   <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0"/>
 </Dependencies>
 <Resources>{languages}</Resources>
 <Applications>
   <Application Id="Folby" Executable="Folby.exe" EntryPoint="Windows.FullTrustApplication">
     <uap:VisualElements DisplayName="Folby" Description="ms-resource:Description"
       Square150x150Logo="Assets\Tile.png" Square44x44Logo="Assets\Icon.png" BackgroundColor="transparent" />
     <Extensions>
       <uap:Extension Category="windows.fileTypeAssociation">
         <uap:FileTypeAssociation Name="markdown">
           <uap:DisplayName>Markdown</uap:DisplayName>
           <uap:SupportedFileTypes>{types}</uap:SupportedFileTypes>
         </uap:FileTypeAssociation>
       </uap:Extension>
     </Extensions>
   </Application>
 </Applications>
 <Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>
</Package>'''


def run_sdk(executable, *params):
    result = subprocess.run([executable, *params], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if result.returncode:
        data = result.stdout
        print(data.decode('utf-16le' if b'\0' in data else 'utf-8', errors='replace'))
        result.check_returncode()


def build(sdk, identity, use_build):
    version = json.loads((ROOT / 'src-tauri/tauri.conf.json').read_text('utf8'))['version']
    xml = manifest(identity, version)
    cli = ['node', ROOT / 'node_modules/@tauri-apps/cli/tauri.js']
    if not use_build:
        subprocess.run([*cli, 'build', '--no-bundle', '--config', CONFIG, '--ci'],
                       cwd=ROOT, check=True)
    source = ROOT / 'src-tauri/target/release'
    program = (source / 'Folby.exe').read_bytes()
    ident = json.loads(CONFIG.read_text('utf8'))['identifier']
    if (ident.encode() not in program or version.encode('utf-16le') not in program
            or b'__TAURI_BUNDLE_TYPE_VAR_UNK' not in program):
        raise ValueError('Expected a matching unbundled Store release build')
    directory = ROOT / 'release' / ('Folby-' + version + '-Store')
    directory.mkdir(exist_ok=True, parents=True)
    (ROOT / '.dev').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT / '.dev') as temp:
        tmp = Path(temp)
        stage = tmp / 'app'
        assets = stage / 'Assets'
        assets.mkdir(parents=True)
        (stage / 'AppxManifest.xml').write_text(xml, encoding='utf-8')
        for tag, description in LANGUAGES.items():
            folder = stage / 'Strings' / tag
            folder.mkdir(parents=True)
            (folder / 'Resources.resw').write_text(
                '<root><data name="Description" xml:space="preserve"><value>'
                + escape(description) + '</value></data></root>', encoding='utf-8')
        sizes = {'Store': 50, 'Tile': 150, 'Icon': 44}
        targets = {f'{label}{suffix}.png': size * scale for label, size in sizes.items()
                   for scale, suffix in [(1, ''), (2, '.scale-200'), (4, '.scale-400')]}
        png = [arg for n in sorted(set(targets.values())) for arg in ['--png', str(n)]]
        subprocess.run([*cli, 'icon', ROOT / 'src-tauri/icons/icon.png',
                        '--output', tmp, *png], cwd=ROOT, check=True)
        for name, size in targets.items():
            shutil.copyfile(tmp / f'{size}x{size}.png', assets / name)
        pri = tmp / 'pri.xml'
        run_sdk(sdk / 'makepri.exe', 'createconfig', '/cf', pri, '/dq', 'en-US')
        config = ET.parse(pri)
        root = config.getroot()
        if root.find('packaging') is not None:
            root.remove(root.find('packaging'))
        config.write(pri, encoding='utf-8', xml_declaration=True)
        run_sdk(sdk / 'makepri.exe', 'new', '/pr', stage, '/cf', pri,
                '/mn', stage / 'AppxManifest.xml', '/of', stage / 'resources.pri')
        # Only the compiled resources go into the package.
        shutil.rmtree(stage / 'Strings')
        for name in ['Folby.exe', 'WebView2Loader.dll']:
            if name == 'Folby.exe' or name.encode() in program:
                shutil.copyfile(source / name, stage / name)
        for name in ['LICENSE', 'THIRD_PARTY_NOTICES.txt']:
            shutil.copyfile(ROOT / name, stage / name)
        package = tmp / f'Folby_{version}_x64.msix'
        run_sdk(sdk / 'makeappx.exe', 'pack', '/d', stage, '/p', package)
        run_sdk(sdk / 'makeappx.exe', 'unpack', '/p', package, '/d', tmp / 'check')
        with zipfile.ZipFile(package) as files:
            if files.testzip() or files.read('Folby.exe') != program:
                raise ValueError('MSIX payload mismatch')
            for file in stage.rglob('*'):
                if file.is_file() and file.name != 'AppxManifest.xml':
                    if files.read(file.relative_to(stage).as_posix()) != file.read_bytes():
                        raise ValueError(f'MSIX resource mismatch: {file.name}')
        package.replace(directory / package.name)
        print(directory / package.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--identity', type=Path, required=True)
    parser.add_argument('--sdk', type=Path, required=True)
    parser.add_argument('--use-build', action='store_true', help='Reuse a freshly built Store executable')
    opts = parser.parse_args()
    build(opts.sdk.resolve(), json.loads(opts.identity.read_text('utf-8-sig')), opts.use_build)

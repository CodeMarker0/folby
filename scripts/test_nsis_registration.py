"""Exercise the real registration macros with a private, disposable HKCU key."""
import json
import os
import re
from pathlib import Path
import subprocess
import tempfile
import unittest
import uuid

if os.name == 'nt':
    import winreg

ROOT = Path(__file__).resolve().parents[1]
COMPILER = Path(os.environ.get('LOCALAPPDATA', '')) / 'tauri/NSIS-3.13/Bin/makensis.exe'


@unittest.skipUnless(os.name == 'nt' and COMPILER.is_file(), 'Requires Tauri NSIS 3.13')
class RegistrationTest(unittest.TestCase):
    def test_installer_and_uninstaller_language_strings(self):
        tauri = ROOT / 'src-tauri'
        languages = json.loads((tauri / 'tauri.conf.json').read_text('utf8'))['bundle']['windows']['nsis']['languages']
        ids = dict(English=1033, SimpChinese=2052, TradChinese=1028, Japanese=1041, Korean=1042,
                   German=1031, Spanish=1034, French=1036, PortugueseBR=1046, Russian=1049)
        source = (tauri / 'nsis/translations.nsh').read_text('utf8')
        upgrade = (tauri / 'nsis/upgrade.nsh').read_text('utf8')
        include = next(line for line in upgrade.splitlines() if 'translations.nsh' in line)
        labels = re.findall(r'^LangString ([\w.]+) \$\{LANG_([A-Z]+)\} "(.+)"$', source, re.M)
        code = ['Unicode true', 'RequestExecutionLevel user', 'SilentInstall silent', 'SilentUnInstall silent',
                'OutFile "probe.exe"', '!define PRODUCTNAME "Folby"', '!define VERSION "1.0.0"',
                '!include "MUI2.nsh"', '!insertmacro MUI_PAGE_INSTFILES', '!insertmacro MUI_UNPAGE_INSTFILES',
                f'!define TAURIDIR "{tauri}"']
        code.extend(f'!insertmacro MUI_LANGUAGE "{lang}"' for lang in languages)
        code.append(include)
        # NSIS resolves localized strings after initialization, once per process.
        for fn in ['.onInit', 'un.onInit']:
            code.extend(['Function ' + fn, r'FileOpen $0 "$EXEDIR\lang.txt" r', 'FileRead $0 $LANGUAGE',
                         'FileClose $0', 'FunctionEnd'])
        for uninstall in [False, True]:
            code.append('Section "Uninstall"' if uninstall else 'Section')
            if not uninstall:
                code.append(r'WriteUninstaller "$EXEDIR\un.exe"')
            code.append(r'FileOpen $0 "$EXEDIR\out.txt" w')
            for key, lang, _ in labels:
                if lang == 'ENGLISH' and key.startswith('un.') == uninstall:
                    code.append(f'FileWriteUTF16LE $0 "$({key})"')
            code.extend(['FileClose $0', 'SectionEnd'])
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'probe.nsi').write_text('\n'.join(code), 'utf-8-sig')
            subprocess.run([COMPILER, '/V2', 'probe.nsi'], cwd=root, check=True, timeout=30)
            for language in languages:
                (root / 'lang.txt').write_text(str(ids[language]), 'ascii')
                for uninstall, cmd in [(False, ['probe.exe']), (True, ['un.exe', '/S', '_?=' + directory])]:
                    with self.subTest(language=language, uninstall=uninstall):
                        subprocess.run([root / cmd[0], *cmd[1:]], cwd=root, check=True, timeout=15)
                        expected = ''.join(text for key, lang, text in labels
                                           if lang == language.upper() and key.startswith('un.') == uninstall)
                        expected = expected.replace('${VERSION}', '1.0.0').replace('${PRODUCTNAME}', 'Folby')
                        actual = (root / 'out.txt').read_bytes().decode('utf-16-le')
                        self.assertEqual(actual, expected.replace(r'$\r$\n', '\r\n'))

    def test_retry_after_partial_registration(self):
        key = 'Software\\FolbyRegistrationTest_' + uuid.uuid4().hex
        user = winreg.HKEY_CURRENT_USER
        with self.assertRaises(FileNotFoundError):
            winreg.OpenKey(user, key)
        base = winreg.CreateKeyEx(user, key, 0, winreg.KEY_ALL_ACCESS)
        self.addCleanup(winreg.DeleteKey, user, key)
        self.addCleanup(base.Close)

        def remove(subkey):
            try:
                winreg.DeleteKey(base, subkey)
            except FileNotFoundError:
                pass

        for subkey in ['Product', 'Uninstall', 'Uninstall\\Other']:
            self.addCleanup(remove, subkey)
        product = winreg.CreateKey(base, 'Product')
        self.addCleanup(product.Close)
        winreg.SetValueEx(product, '', 0, winreg.REG_SZ, 'previous path')
        winreg.SetValueEx(product, 'Language', 0, winreg.REG_SZ, '1041')

        nsis = ROOT / 'src-tauri/nsis'
        self.assertIn('!insertmacro FolbyPublishRegistration', (nsis / 'installer.nsi').read_text('utf-8'))
        source = (nsis / 'upgrade.nsh').read_text('utf-8')
        macros = source[source.index('!macro FolbyRegister '):source.index('!macro FolbyRestoreFile ')]
        harness = r'''
Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "probe.exe"
!include LogicLib.nsh
!define ARCH "x64"
!define VERSION "1.0.0"
!define MAINBINARYNAME "RegistrationTest"
!define PRODUCTNAME "RegistrationTest"
!define MANUFACTURER "Test"
!define HOMEPAGE ""
!define UNINSTKEY "@key@\Uninstall"
!define MANUPRODUCTKEY "@key@\Product"
Var PreviousInstallDir
Var InstalledSize
Var FolbyFailedRestore
@macros@
Section
  SetShellVarContext current
  SetRegView 64
  StrCpy $PreviousInstallDir "@previous@"
  StrCpy $INSTDIR "$EXEDIR"
  StrCpy $InstalledSize 42
  !insertmacro FolbyPublishRegistration
  Goto done
  folby_publish_failed:
    SetErrorLevel 7
    ${IfThen} $FolbyFailedRestore = 1 ${|} SetErrorLevel 8 ${|}
  done:
SectionEnd
'''.replace('@key@', key)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def run(body, upgrade=False):
                code = harness.replace('@previous@', '$EXEDIR' if upgrade else '')
                (root / 'probe.nsi').write_text(code.replace('@macros@', body), 'utf-8-sig')
                subprocess.run([COMPILER, '/WX', '/V1', 'probe.nsi'], cwd=root, check=True, timeout=30)
                return subprocess.run([root / 'probe.exe'], cwd=root, timeout=10).returncode

            # A registry key component longer than 255 characters makes the
            # real write fail. Check both a partial record and the final path.
            for field in ['"${UNINSTKEY}" "DisplayIcon"', '"${MANUPRODUCTKEY}" ""']:
                self.assertEqual(macros.count(field), 1)
                invalid = field.replace('" "', '\\' + 'X' * 260 + '" "')
                self.assertEqual(run(macros.replace(field, invalid)), 7)
                with self.assertRaises(FileNotFoundError):
                    winreg.OpenKey(base, 'Uninstall')
                self.assertEqual(winreg.QueryValueEx(product, '')[0], 'previous path')

            # A concurrent child key prevents nonrecursive rollback.
            foreign = r'  WriteRegStr SHCTX "${UNINSTKEY}\Other" "Keep" "existing"'
            self.assertEqual(run(macros.replace('  ClearErrors', foreign + '\n  SetErrors')), 8)
            with winreg.OpenKey(base, 'Uninstall\\Other') as child:
                self.assertEqual(winreg.QueryValueEx(child, 'Keep')[0], 'existing')
            winreg.DeleteKey(base, 'Uninstall\\Other')
            winreg.DeleteKey(base, 'Uninstall')

            with winreg.CreateKey(base, 'Uninstall') as existing:
                winreg.SetValueEx(existing, 'Keep', 0, winreg.REG_SZ, 'existing')
                self.assertEqual(run(macros), 7)
                self.assertEqual(winreg.QueryInfoKey(existing)[1], 1)
                self.assertEqual(winreg.QueryValueEx(existing, 'Keep')[0], 'existing')
            winreg.DeleteKey(base, 'Uninstall')
            self.assertEqual(run(macros), 0)
            with winreg.OpenKey(base, 'Uninstall') as installed:
                self.assertEqual(winreg.QueryValueEx(installed, 'DisplayVersion')[0], '1.0.0')
                self.assertEqual(run(macros, upgrade=True), 0)
            self.assertEqual(winreg.QueryValueEx(product, '')[0], str(root))
            self.assertEqual(winreg.QueryValueEx(product, 'Language')[0], '1041')


if __name__ == '__main__':
    unittest.main()

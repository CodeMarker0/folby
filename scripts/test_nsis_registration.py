"""Exercise the real registration macros with a private, disposable HKCU key."""
import os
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

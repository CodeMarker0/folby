"""Tests use generated files and fake signatures. No credentials or uploads."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from tag_release import ASSETS, EXTRA, assemble, prepare, release_version, ROOT, config


class ReleaseTagTest(unittest.TestCase):
    def test_stable_and_preview(self):
        for tag in ('1.2.3', 'v0.9.10', 'v1.0.0-beta.1', 'v12.3.45-rc.2', '1.2.3-alpha.0'):
            self.assertEqual(release_version(tag), tag.removeprefix('v'))

    def test_invalid_and_path_like_tags(self):
        for tag in ('latest', 'v1.2', 'v01.2.3', 'v65536.0.0', '2.0.0+test',
                    'v1.2.3\n', 'v1.0.0-rc', 'v1.0.0-beta.01', 'v1/2.3.4', '--help'):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                release_version(tag)

    def test_stamping_is_repeatable_and_never_edits_dependency_versions(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ('package.json', 'package-lock.json', 'src-tauri/tauri.conf.json',
                         'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'THIRD_PARTY_NOTICES.txt',
                         'docs/GUIDE.md', 'docs/GUIDE.en.md', 'docs/GUIDE.ja.md', 'docs/LINUX.md'):
                p = root/name
                p.parent.mkdir(exist_ok=True)
                p.write_bytes((ROOT/name).read_bytes())
            before = json.loads((root/'package-lock.json').read_text('utf-8'))['packages']
            prepare(root, '123.4.5')
            prepare(root, '123.4.5')
            after = json.loads((root/'package-lock.json').read_text('utf-8'))['packages']
            self.assertEqual(config(root)['version'], '123.4.5')
            self.assertEqual(after['']['version'], '123.4.5')
            del before[''], after['']
            self.assertEqual(before, after)
            self.assertIn('name = "folby"\nversion = "123.4.5"', (root/'src-tauri/Cargo.lock').read_text('utf-8'))

    def test_missing_extra_or_empty_packages_abort(self):
        for fault in ('missing', 'unexpected', 'empty'):
            with self.subTest(fault=fault), tempfile.TemporaryDirectory() as folder:
                d = Path(folder)
                for suffix in (*ASSETS.values(), *EXTRA):
                    (d/('Folby_2.0.0_'+suffix)).write_bytes(b'payload')
                app = d/'Folby_2.0.0_x64-setup.exe'
                if fault == 'missing':
                    app.unlink()
                elif fault == 'unexpected':
                    (d/'stray.key').write_bytes(b'extra')
                else:
                    app.write_bytes(b'')
                with self.assertRaises(ValueError):
                    assemble(d, 'v2.0.0', lambda *_: self.fail('called signer before validation'))

    def test_signed_platforms_and_checksums(self):
        def sign(path, version, key):
            self.assertEqual(version, '2.0.0-beta.1')
            self.assertTrue(key)
            (path.parent/(path.name + '.sig')).write_text('signature', encoding='ascii')
            return 'signature'

        with tempfile.TemporaryDirectory() as folder:
            d = Path(folder)
            for suffix in (*ASSETS.values(), *EXTRA):
                (d/('Folby_2.0.0-beta.1_'+suffix)).write_bytes(suffix.encode())
            assemble(d, 'v2.0.0-beta.1', sign)
            value = json.loads((d/'latest.json').read_text('utf-8'))
            self.assertEqual(set(value['platforms']), set(ASSETS))
            self.assertTrue(value['platforms']['windows-aarch64']['url'].endswith('_arm64-setup.exe'))
            self.assertTrue(value['platforms']['windows-x86_64']['url'].endswith('_x64-setup.exe'))
            self.assertTrue((d/'Folby_2.0.0-beta.1_arm64-portable.zip').is_file())
            for key, item in value['platforms'].items():
                self.assertEqual(item['signature'], 'signature')
                self.assertEqual(item['url'], 'https://github.com/CodeMarker0/folby/releases/download/'
                                 'v2.0.0-beta.1/Folby_2.0.0-beta.1_' + ASSETS[key])
            sums = (d/'SHA256SUMS.txt').read_text('ascii').splitlines()
            self.assertEqual(len(sums), len(list(d.iterdir()))-1)
            for line in sums:
                digest, name = line.split('  ')
                self.assertEqual(hashlib.sha256((d/name).read_bytes()).hexdigest(), digest)


if __name__ == '__main__':
    unittest.main()

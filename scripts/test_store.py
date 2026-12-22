import unittest
from xml.etree import ElementTree as ET

from store import LANGUAGES, manifest, version_for_store


class StorePackageTest(unittest.TestCase):
    def test_only_stable_versions(self):
        self.assertEqual(version_for_store('1.1.6'), '1.1.6.0')
        for value in ('1.1.6-rc.1', '1.2', '1.2.3.4', '1.65536.0', '01.2.3', '1.1.2 '):
            with self.subTest(value=value), self.assertRaises(ValueError):
                version_for_store(value)

    def test_identity_languages_and_desktop_permissions(self):
        identity = dict(Name='Example.Folby', Publisher='CN=Example', PublisherDisplayName='A & B')
        root = ET.fromstring(manifest(identity, '1.2.3'))
        package = root.find('{*}Identity').attrib
        self.assertEqual(package['Name'], identity['Name'])
        self.assertEqual(package['Publisher'], identity['Publisher'])
        self.assertEqual(package['ProcessorArchitecture'], 'x64')
        self.assertEqual(package['Version'], '1.2.3.0')
        self.assertEqual(root.findtext('.//{*}PublisherDisplayName'), 'A & B')
        self.assertEqual(root.find('.//{*}TargetDeviceFamily').get('Name'), 'Windows.Desktop')
        self.assertEqual([e.get('Name') for e in root.findall('.//{*}Capability')], ['runFullTrust'])
        self.assertEqual({e.get('Language') for e in root.findall('.//{*}Resource')}, set(LANGUAGES))
        self.assertIn('.md', [e.text for e in root.findall('.//{*}FileType')])
        for field in identity:
            with self.subTest(field=field), self.assertRaises(ValueError):
                manifest({**identity, field: ''}, '1.2.3')


if __name__ == '__main__':
    unittest.main()

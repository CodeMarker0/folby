"""Checks for the local release validator. Run with python scripts/test_release.py."""
import io
import lzma
import zlib
from pathlib import Path
import runpy
import subprocess
import tarfile
import unittest
import zipfile

validator = runpy.run_path(str(Path(__file__).with_name("verify-release.py")))


def make_zip(entries):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        for name, content in entries:
            archive.writestr(name, content)
    return zipfile.ZipFile(stream)


class ReleaseTest(unittest.TestCase):
    def test_windows_architecture_rejects_swapped_or_truncated_binaries(self):
        check = validator['verify_machine']
        for arch, machine in [('x64', 0x8664), ('arm64', 0xaa64)]:
            image = b'MZ'.ljust(60, b'\0') + (64).to_bytes(4, 'little')
            image += b'PE\0\0' + machine.to_bytes(2, 'little') + bytes(18) + b'\x0b\x02'
            check(image, arch)
            with self.assertRaises(ValueError):
                check(image, 'arm64' if arch == 'x64' else 'x64')
            for invalid in (image[:-1], image[:-2]+b'\x0b\x01', b'MZ'):
                with self.assertRaises(ValueError):
                    check(invalid, arch)

    def invalid_zip(self, *names):
        with make_zip((name, b"") for name in names) as z, self.assertRaises(ValueError):
            validator["archive_files"](z)

    def test_bad_archive_names(self):
        for name in ("/docs/file", r"..\文稿", "C:/foo", "src/.git/HEAD", "FolbyData/drafts"):
            with self.subTest(path=name):
                self.invalid_zip(name)
        self.invalid_zip("docs/Foo", r"Docs\foo")

    def test_reject_zip_symlinks(self):
        member = zipfile.ZipInfo("link")
        member.create_system = 3
        member.external_attr = 0o120777 << 16
        self.invalid_zip(member)

    def test_archive_has_original_source(self):
        args = ["git", "archive", "--format=zip", "--prefix=src/", "HEAD"]
        data = subprocess.check_output(args, cwd=validator["ROOT"])
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            entries = validator["archive_files"](z)
            validator["compare_source"](z, entries, "src/")
            # Same file count, names, commit comment and valid ZIP checksums.
            key = "src/src/main.ts"
            with make_zip((name, b"wrong" if name == key else z.read(entry))
                          for name, entry in entries.items()) as changed:
                changed.comment = z.comment
                with self.assertRaisesRegex(ValueError, "Source differs from HEAD"):
                    validator["compare_source"](changed, validator["archive_files"](changed), "src/")

    @staticmethod
    def nsis_image(blocks):
        def word(n):
            return n.to_bytes(4, "little")

        payload = b"".join(word(len(data)) + data for data in [b"index", *blocks])
        compressed = lzma.compress(payload, format=lzma.FORMAT_RAW, filters=[
            {"id": lzma.FILTER_LZMA1, "dict_size": 8192}])
        data = b"\x5d" + word(8192) + compressed
        body = word(0) + b"\xef\xbe\xad\xdeNullsoftInst" + word(5) + word(32 + len(data)) + data
        return b"MZ".ljust(512, b"\0") + body + word(zlib.crc32(body))

    def test_nsis_matches_portable_and_resources(self):
        portable = b"MZ__TAURI_BUNDLE_TYPE_VAR_UNKapp"
        installed = portable.replace(b"UNK", b"NSS")
        check = validator["verify_nsis"]
        resources = {"license": b"license text"}
        check(self.nsis_image([installed, *resources.values()]), portable, resources)
        for bad in ([portable], [installed], [installed, installed, b"license text"],
                    [installed + b"extra", b"license text"]):
            with self.assertRaises(ValueError):
                check(self.nsis_image(bad), portable, resources)

    def test_nsis_rejects_truncation_crc_and_invalid_blocks(self):
        image = self.nsis_image([b"content"])
        for bad in (b"MZ", image[:-1], image[:-4] + bytes(4), self.nsis_image([b""])):
            with self.assertRaises(ValueError):
                validator["nsis_blocks"](bad)

    def test_bad_deb_container(self):
        for data in (b"!", b"!<arch>\n", b"!<arch>\ncontrol.tar.xz"):
            with self.assertRaises(ValueError):
                validator["deb_parts"](data)

    def test_deb_members(self):
        for name, kind, uid, valid in (
            ("./usr/bin/folby", tarfile.REGTYPE, 0, True),
            ("../usr/bin/folby", tarfile.REGTYPE, 0, False),
            ("./usr/bin/folby", tarfile.SYMTYPE, 0, False),
            ("./usr/bin/folby", tarfile.REGTYPE, 1000, False),
        ):
            with self.subTest(path=name, kind=kind, uid=uid):
                stream = io.BytesIO()
                with tarfile.open(mode="w:xz", fileobj=stream) as archive:
                    entry = tarfile.TarInfo(name)
                    entry.type = kind
                    entry.uid = uid
                    archive.addfile(entry)
                if valid:
                    self.assertIn("usr/bin/folby", validator["deb_files"](stream.getvalue()))
                else:
                    with self.assertRaises(ValueError):
                        validator["deb_files"](stream.getvalue())


if __name__ == "__main__":
    unittest.main()


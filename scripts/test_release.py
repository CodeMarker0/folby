"""Checks for the local release validator. Run with python scripts/test_release.py."""
import io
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
    def invalid_zip(self, *names):
        with make_zip((name, b"") for name in names) as z, self.assertRaises(ValueError):
            validator["archive_files"](z)

    def test_bad_archive_names(self):
        for name in ("/docs/file", r"..\文稿", "C:/foo", "src/.git/HEAD", "QiyeData/drafts"):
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

    def test_bad_deb_container(self):
        for data in (b"!", b"!<arch>\n", b"!<arch>\ncontrol.tar.xz"):
            with self.assertRaises(ValueError):
                validator["deb_parts"](data)

    def test_deb_members(self):
        for name, kind, uid, valid in (
            ("./usr/bin/qiye", tarfile.REGTYPE, 0, True),
            ("../usr/bin/qiye", tarfile.REGTYPE, 0, False),
            ("./usr/bin/qiye", tarfile.SYMTYPE, 0, False),
            ("./usr/bin/qiye", tarfile.REGTYPE, 1000, False),
        ):
            with self.subTest(path=name, kind=kind, uid=uid):
                stream = io.BytesIO()
                with tarfile.open(mode="w:xz", fileobj=stream) as archive:
                    entry = tarfile.TarInfo(name)
                    entry.type = kind
                    entry.uid = uid
                    archive.addfile(entry)
                if valid:
                    self.assertIn("usr/bin/qiye", validator["deb_files"](stream.getvalue()))
                else:
                    with self.assertRaises(ValueError):
                        validator["deb_files"](stream.getvalue())


if __name__ == "__main__":
    unittest.main()


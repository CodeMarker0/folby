"""Exercise trusted Folby .deb files without changing the host's package database.

Run as a regular user. This tests dpkg unpack, upgrade and removal. Use apt's
dependency simulation and smoke.sh separately to test the runtime.
"""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def exercise(work, packages):
    root = work.resolve()
    admin = root / "var/lib/dpkg"
    for name in ("info", "updates", "triggers"):
        (admin / name).mkdir(parents=True, exist_ok=True)
    (admin / "status").touch()
    document = root / "home/test/Documents/湖上 🌿.md"
    document.parent.mkdir(parents=True)
    text = "\ufeff# 手记\r\n\r\n保存此文件。".encode()
    document.write_bytes(text)
    app = root / "usr/bin/folby"
    launcher = root / "usr/share/applications/folby.desktop"
    command = ["dpkg", f"--root={root}", f"--log={root}/dpkg.log", "--force-not-root"]
    query = ["dpkg-query", f"--admindir={admin}", "--show", "--showformat=${Version}", "folby"]
    previous = set()
    for package in packages:
        package = package.resolve(strict=True)
        if output("dpkg-deb", "-f", package, "Package") != "folby":
            raise ValueError("Expected a Folby package")
        version = output("dpkg-deb", "-f", package, "Version")
        subprocess.run([*command, "--unpack", package], check=True)
        if output(*query) != version or not os.access(app, os.X_OK) or not launcher.is_file():
            raise RuntimeError("Incorrect package state")
        manifest = (admin / "info/folby.md5sums").read_text().splitlines()
        paths = set()
        for entry in manifest:
            checksum, name = entry.split("  ", 1)
            path = (root / name).resolve(strict=True)
            if not path.is_relative_to(root) or path in paths:
                raise ValueError("Unexpected manifest path")
            if hashlib.md5(path.read_bytes(), usedforsecurity=False).hexdigest() != checksum:
                raise ValueError(f"Wrong contents for {name}")
            paths.add(path)
        if not {app, launcher} <= paths or document.read_bytes() != text:
            raise RuntimeError("Incomplete package or modified document")
        if any(path.exists() for path in previous - paths):
            raise RuntimeError("An obsolete file survived the upgrade")
        previous = paths
        print(f"Verified {version} and {len(paths)} installed files", flush=True)
    subprocess.run([*command, "--remove", "folby"], check=True)
    if any(path.exists() for path in paths) or document.read_bytes() != text:
        raise RuntimeError("Failed to remove package cleanly")
    print("Removed Folby and retained the document", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packages", nargs="+", type=Path)
    args = parser.parse_args()
    if os.geteuid() == 0:
        raise SystemExit("Use an unprivileged account for this test")
    with tempfile.TemporaryDirectory(prefix="folby-dpkg-") as directory:
        exercise(Path(directory), args.packages)

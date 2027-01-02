#!/usr/bin/env python3
"""Build a native Linux binary and a local Debian package without a privileged install."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[2]
TAURI = ROOT / "src-tauri"
PRODUCT = json.loads((TAURI / "tauri.conf.json").read_text(encoding="utf-8"))["productName"]
if not re.fullmatch(r"[A-Za-z][A-Za-z0-9.-]*", PRODUCT):
    raise SystemExit("Expected a portable product name in tauri.conf.json")
DESKTOP = f"""[Desktop Entry]
Type=Application
Name={PRODUCT}
GenericName=Markdown Editor
GenericName[zh_CN]=Markdown 编辑器
GenericName[ja]=Markdown エディタ
Comment=Write and edit local Markdown documents
Comment[zh_CN]=撰写与编辑本地 Markdown 文稿
Comment[ja]=ローカルの Markdown 文書を作成・編集します
TryExec=folby
Exec=folby %F
Icon=folby
StartupWMClass=Folby
Terminal=false
Categories=Utility;TextEditor;
MimeType=text/markdown;text/x-markdown;text/plain;
Keywords=Folby;Markdown;Editor;Writing;
Keywords[zh_CN]={PRODUCT};Markdown;编辑;写作;
Keywords[ja]=Folby;Markdown;エディタ;執筆;
"""


def install(source, target, mode=0o644):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    target.chmod(mode)


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(0o644)


def package(staging, executable, version, arch):
    staging.chmod(0o755)
    # The updater must identify this as a dpkg-managed executable. The
    # Tauri bundler normally stamps this marker after Cargo finishes.
    target = staging / "usr/bin/folby"
    install(executable, target, 0o755)
    image = target.read_bytes()
    marker = b"__TAURI_BUNDLE_TYPE_VAR_UNK"
    if image.count(marker) != 1:
        raise ValueError("Missing or ambiguous Tauri package marker")
    target.write_bytes(image.replace(marker, b"__TAURI_BUNDLE_TYPE_VAR_DEB"))
    share = staging / "usr/share"
    desktop = share / "applications/folby.desktop"
    write(desktop, DESKTOP)
    if shutil.which("desktop-file-validate"):
        subprocess.run(["desktop-file-validate", desktop], check=True)
    for icon in sorted((TAURI / "icons").glob("*.png")):
        width, height = struct.unpack(">II", icon.read_bytes()[16:24])
        size = f"{width}x{height}"
        install(icon, share / f"icons/hicolor/{size}/apps/folby.png")
    for name in ("THIRD_PARTY_NOTICES.txt", "LICENSE", "LICENSE-MIT", "docs/LINUX.md"):
        source = ROOT / name
        if source.is_file():
            install(source, share / "doc/folby" / source.name)

    payload = sorted(p for p in (staging / "usr").rglob("*") if p.is_file())
    size = sum((p.stat().st_size + 1023) // 1024 for p in payload)
    write(staging / "DEBIAN/control", f"""Package: folby
Version: {version.replace('-', '~', 1)}
Architecture: {arch}
Section: editors
Priority: optional
Maintainer: {PRODUCT}
Installed-Size: {size}
Depends: libc6 (>= 2.35), libgcc-s1, libgtk-3-0 (>= 3.24), libglib2.0-0 (>= 2.70), libwebkit2gtk-4.1-0 (>= 2.44), libjavascriptcoregtk-4.1-0, libsoup-3.0-0, libwayland-client0, libdbus-1-3, libssl3, ca-certificates, xdg-utils, xdg-desktop-portal, xdg-desktop-portal-gtk | xdg-desktop-portal-backend
Recommends: fonts-noto-cjk
Description: {PRODUCT} desktop Markdown editor
 A local-first Markdown editor with live formatting, file history,
 offline HTML export and print support.
""")
    # Debian's md5sums file is consumed by dpkg --verify.
    write(staging / "DEBIAN/md5sums", "".join(
        f"{hashlib.md5(p.read_bytes(), usedforsecurity=False).hexdigest()}  {p.relative_to(staging)}\n"
        for p in payload
    ))
    for directory in staging.rglob("*"):
        if directory.is_dir():
            directory.chmod(0o755)

    release = ROOT / "release"
    release.mkdir(exist_ok=True)
    target = release / f"{PRODUCT}_{version}_{arch}.deb"
    with tempfile.TemporaryDirectory(dir=release) as dest:
        temp = Path(dest) / target.name
        subprocess.run(
            ["dpkg-deb", "--build", "--root-owner-group", "-Zxz", staging, temp],
            check=True, env={**os.environ, "DPKG_DEB_THREADS_MAX": "2"},
        )
        temp.replace(target)
    print(f"{hashlib.sha256(target.read_bytes()).hexdigest()}  {target}")


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--use-dist", action="store_true", help="reuse a tested Vite production build")
    config = args.parse_args()
    if not config.use_dist:
        subprocess.run(["npm", "run", "build"], cwd=ROOT, check=True)
    if not (ROOT / "dist/index.html").is_file():
        raise SystemExit("Missing dist/index.html. First run npm ci and npm run build.")
    metadata = json.loads(subprocess.check_output(
        ["cargo", "metadata", "--locked", "--no-deps", "--format-version", "1"], cwd=TAURI,
    ))
    version = next(p["version"] for p in metadata["packages"] if p["name"] == "folby")
    arch = subprocess.check_output(["dpkg", "--print-architecture"], text=True).strip()
    subprocess.run([
        "cargo", "build", "--locked", "--release", "--features", "tauri/custom-protocol",
        "-j", os.environ.get("CARGO_BUILD_JOBS", "2"),
    ], cwd=TAURI, check=True)
    executable = Path(metadata["target_directory"]) / "release/folby"
    with tempfile.TemporaryDirectory(prefix="folby-deb-") as staging:
        package(Path(staging), executable, version, arch)


if __name__ == "__main__":
    main()

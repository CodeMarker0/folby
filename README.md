# Folby

**English** · [简体中文](README.zh-CN.md) · [日本語ガイド](docs/GUIDE.ja.md)

Folby is a free, local-first Markdown editor for Windows, macOS and Linux. Write in live preview, switch to source without losing your place, and share a document with its images in one ZIP. Your files, drafts and history stay on your device. No account required.

[Website](https://folby.byterunning.cn/) · [Try in your browser](https://folby.byterunning.cn/play) · [**Download Folby**](https://folby.byterunning.cn/download) · [User guide](docs/GUIDE.en.md) · [Changelog](CHANGELOG.md) · [GitHub Releases](https://github.com/CodeMarker0/folby/releases/latest)

![Editing Morning Lake in Folby on Windows](web/static/editor-en-light.webp)

## Get started

Choose the Windows installer or portable ZIP for **x64** (Intel and AMD) or **ARM64** (Windows on Arm). The macOS disk image supports Apple silicon and Intel. Linux builds are available as amd64 Debian packages.

Windows downloads have no Authenticode publisher signature. The macOS app has no Developer ID signature or notarization. Compare your download with the SHA-256 list on the [release page](https://github.com/CodeMarker0/folby/releases/latest). In PowerShell, run `Get-FileHash -Algorithm SHA256 <file>`.

Before upgrading, save important drafts as files. Settings, drafts and history from versions up to 1.1.4 do not migrate automatically. See the [installation and update guide](docs/GUIDE.en.md).

Folby follows the system language by default. Choose **Settings → Appearance → Language** to switch between English, Simplified Chinese, Traditional Chinese, Japanese, Korean, German, Spanish, French, Brazilian Portuguese and Russian.

## Write and share

- **Edit in place.** Press `Ctrl + /` to switch between live preview and source. Both views share selection and undo history. Fold sections in the outline or move them as a unit.
- **Style as you type.** Combine bold, italic, strikethrough and highlight before typing. Folby waits for committed text before inserting Markdown markers.
- **Work with tables.** Type `| Name | Notes |` and press Enter. Drag rows and columns to reorder them. Alignment, images and equations move with the content. Drag images between prose and cells.
- **Write code and diagrams.** Search for a language after typing three backticks, or press `Alt + ↓` inside a code block. Review numbered lines and preview Mermaid diagrams offline.
- **Recover a passage.** Compare saved versions and restore individual sections without losing more recent changes elsewhere.
- **Check before sharing.** Press `Ctrl + Shift + J` to find missing images, broken heading links, unclosed fences and diagram errors. Bundle Markdown and local images in one ZIP. Only the copy gets new image paths.
- **Export and print.** Create standalone HTML, use the system print dialog or export a PDF on Windows without browser headers or footers.

Public HTTPS images load automatically near the viewport. Turn this off in **Settings → Image** before opening untrusted files. Right-click a local image to upload it to PicGo or an HTTPS image host you configure.

Press F1 for the built-in guide, type `/` on an empty line to insert a block, or use `Ctrl + Shift + P` for the command palette. Most shortcuts use ⌘ on macOS. Closing the last tab leaves an empty workspace with your recent documents.

## Run from source

Install Git, Node.js 24, npm, stable Rust and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). Run these commands from the repository root.

```sh
npm ci
npm run desktop
```

Use `npm run dev:web` for the website and browser playground. The playground stores its notebook in IndexedDB. The separate `npm run dev` command starts the desktop UI with an in-memory development filesystem that resets on reload.

| Target | Build |
| --- | --- |
| Windows x64 or ARM64 | Use native Rust MSVC, Visual Studio C++ desktop tools, Windows SDK and WebView2. Run `npm run package`. Look in `src-tauri/target/release/bundle/nsis/`. |
| Microsoft Store x64 | Follow the [MSIX instructions](docs/STORE.md) on Windows. This edition uses a separate profile and Store-managed updates. |
| Linux x86-64 | Install GTK 3, WebKitGTK 4.1 and the [Linux build dependencies](docs/LINUX.md). Run `python3 scripts/linux/build.py`. |
| macOS 13.3+ | Install Xcode Command Line Tools and run `npx tauri build --bundles app,dmg` on a Mac. Signing, notarization and device testing are separate steps. |

For a Windows GNU build, install `stable-x86_64-pc-windows-gnu`, unpack WinLibs x64 UCRT so that `.dev/mingw64/bin/gcc.exe` exists, then run `.\scripts\with-gnu.ps1 package`. Keep the matching WebView2 loader with portable builds.

## Contributing

Folby uses Rust, Tauri and CodeMirror. The editor, live rendering, tables and IME handling live in `src/editor/`. Native file access, atomic saves, recovery, image handling and OS integration live in `src-tauri/src/`. Tab state and concurrent saves are in `src/session.ts`. Document statistics and the outline come from `src/analysis.ts`.

See `src/preflight/`, `src/publish/` and `src/revisions/` for document checks, export and revision comparison. Run `npm test` and `npm run test:web` for unit tests. The [testing guide](docs/TESTING.md), [web deployment guide](docs/WEB.md) and [desktop workflow](.github/workflows/desktop.yml) cover integration and packaging.

When [reporting a bug](https://github.com/CodeMarker0/folby/issues), include your OS, Folby version, a minimal example and the expected behavior. Remove private paths, personal images and access tokens.

## Code signing policy

[GitHub Actions](.github/workflows/release.yml) builds releases from version tags in this public repository. The maintainer, [@CodeMarker0](https://github.com/CodeMarker0), reviews external contributions, manages merges and approves releases. Only the maintainer can approve a release.

- Windows packages currently have no publisher signature. SignPath Foundation has not approved or signed these builds.
- Each release includes SHA-256 checksums. A separate Tauri update key signs downloads for the desktop updater. Clients check the signature and its bound version. Prereleases stay off the stable update channel.
- The [privacy policy](PRIVACY.md) describes local storage, image requests and update checks. Automatic checks are enabled by default and can be disabled under **Settings → Storage**. To check manually, open **About Folby**.
- The [release guide](docs/RELEASING.md) covers cross-platform builds, key management and installation tests.

## License

Copyright (c) 2026 Folby contributors

Folby is licensed under the [GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`). Earlier versions released under the [MIT License](LICENSE-MIT) retain their original terms.

See [third-party notices](THIRD_PARTY_NOTICES.txt) for components and fonts, and [artwork credits](docs/ARTWORK.md) for the logo and illustrations.

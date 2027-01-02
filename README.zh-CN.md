# Folby

[English](README.md) · **简体中文** · [日本語ガイド](docs/GUIDE.ja.md)

**写好一篇，连图交稿。** Folby 是一款本地优先的桌面 Markdown 编辑器，用 Rust、Tauri 和 CodeMirror 构建。无需注册，文稿、草稿与历史保存在自己的设备上。

[官网](https://folby.byterunning.cn/) · [在线体验](https://folby.byterunning.cn/play) · [**下载正式版**](https://github.com/CodeMarker0/folby/releases/latest) · [简体中文](docs/GUIDE.md) · [English](docs/GUIDE.en.md) · [日本語](docs/GUIDE.ja.md) · [更新记录](CHANGELOG.zh-CN.md)

![Folby 在 Windows 上编辑含插图的 Markdown 文章](docs/screenshots/windows-light.png)

本地运行官网与浏览器编辑器请使用 `npm run dev:web`。独立构建、数据存储和 Cloudflare Pages 配置见[网站开发与部署](docs/WEB.md)。

## 免费下载

[GitHub Releases](https://github.com/CodeMarker0/folby/releases) 提供 Windows 安装包和便携版、Linux amd64 deb 以及 macOS 通用包。Intel 和 AMD 电脑请选 **x64**，搭载骁龙等 Arm 处理器的 Windows 电脑请选 **ARM64**。带有 **Pre-release** 标签的版本适合测试，请备份重要文稿。Windows 文件目前**未做 Authenticode 发布者签名**，macOS 构建未通过 Developer ID 签名与公证。请在发布页核对 SHA-256，Windows 可以使用 `Get-FileHash -Algorithm SHA256 文件名`。

**升级前**请另存重要文稿和草稿。1.1.4 及更早版本的设置、草稿和历史不会自动迁移。安装、升级与卸载详见[使用手册](docs/GUIDE.md)。

界面默认跟随系统语言，可在 **偏好设置 → 外观 → 界面语言** 切换。内置简体中文、繁體中文、English、日本語、한국어、Deutsch、Español、Français、Português (Brasil) 和 Русский。

## 写作与交稿

- 实时排版和源码模式共享选区与撤销历史。大纲可以折叠、定位和移动整个章节。
- 版本历史支持逐段对比，勾选需要找回的内容，其他修改留在原处。
- 发稿检查定位丢失的插图、失效的标题链接、未闭合的代码围栏和无法渲染的图表。
- 连图打包将文稿和可用的本地配图放进一个 ZIP，仅调整副本的图片路径。
- 拖动表格行列即可调整顺序，列对齐、图片和公式随内容移动。图片也可以在正文和表格之间拖放。
- 表格支持粘贴图片、编辑公式和跳转脚注。代码块显示行号，支持语法高亮和离线 Mermaid 预览。
- 公网 HTTPS 图片靠近屏幕时自动加载，可在偏好设置中关闭。右键本地图片可上传到 PicGo 或 HTTPS 图床。
- 支持导出独立 HTML 和打印。

首次打开可按 F1 阅读内置指南。按 `Ctrl + /` 切换源码模式。在实时排版模式下输入 `| 名称 | 说明 |` 后按 Enter 建表。在空行输入 `/` 插入内容块，按 `Ctrl + Shift + P` 打开命令面板，按 `Ctrl + Shift + J` 检查文稿。macOS 上大部分快捷键使用 ⌘ 替代 Ctrl。

输入三个反引号后继续输入语言名，或在代码块内按 `Alt + ↓` 搜索语法。使用方向键选择，按 Enter 确认。Windows 版的“导出 PDF”用正文标题命名，不添加浏览器页眉页脚。

## 从源码运行

准备 Git、Node.js 24、npm、稳定版 Rust 和 [Tauri 的平台构建依赖](https://v2.tauri.app/start/prerequisites/)。在仓库根目录执行以下命令。

```sh
npm ci
npm run desktop
```

单独启动 `npm run dev` 使用仅供开发的内存文件系统，刷新网页会清空模拟文稿。需要读写真实文件时请启动桌面程序。

| 平台 | 构建方式 |
| --- | --- |
| Windows x64 / ARM64 | 在相应架构的 Windows 上安装原生 Rust MSVC 工具链、Visual Studio C++ 桌面工具、Windows SDK 和 WebView2，运行 `npm run package`。安装程序输出到 `src-tauri/target/release/bundle/nsis/`。 |
| Microsoft Store x64 | 在 Windows 上使用 [MSIX 构建说明](docs/STORE.md)。商店版单独保存应用数据，由商店管理更新。 |
| Linux x86-64 | 安装 GTK 3、WebKitGTK 4.1 等依赖，使用 `python3 scripts/linux/build.py` 生成 deb 包，详见 [Linux 说明](docs/LINUX.md)。 |
| macOS 13.3+ | 安装 Xcode 命令行工具，在 Mac 上执行 `npx tauri build --bundles app,dmg`。签名、公证和实机验证需要单独完成。 |

Windows 也可通过 GNU 工具链构建。安装 `stable-x86_64-pc-windows-gnu` 并把 WinLibs 的 x64 UCRT 编译器解压到 `.dev/mingw64/`，使 `.dev/mingw64/bin/gcc.exe` 存在。执行 `.\scripts\with-gnu.ps1 package`。便携运行时需保留配套的 WebView2 加载器。

## 参与开发

- `src/editor/` 负责 Markdown 编辑、视口渲染、表格与输入法。
- `src-tauri/src/` 负责文件授权、原子保存、草稿、备份、图片和系统集成。
- `src/session.ts` 管理标签、切换和并发保存。文稿统计和大纲计算在 `src/analysis.ts`。
- `src/preflight/`、`src/publish/` 与 `src/revisions/` 分别处理发稿检查、导出和版本比较。

贡献前请阅读[测试指南](docs/TESTING.md)。[桌面构建工作流](.github/workflows/desktop.yml)用于在三个平台验证并打包。提交问题时请附上系统、应用版本、最小复现文稿和预期结果，移除私人路径、原图及访问令牌。

## Code signing policy

发布构建由 [GitHub Actions](.github/workflows/release.yml) 从本仓库的版本标签生成。提交、合并审核和发布批准由项目维护者 [@CodeMarker0](https://github.com/CodeMarker0) 负责。外部贡献需要审核，只有维护者可批准发布。项目采用 GPLv3 许可，公开源码和构建步骤。

- 当前 Windows 版本没有发布者签名，尚未获 SignPath Foundation 批准或签名。
- 发布页提供 SHA-256。自动更新使用独立的 Tauri 更新密钥，客户端校验下载内容和签名绑定的版本。测试版不会推送到正式更新通道。
- [Privacy policy · 隐私政策](PRIVACY.zh-CN.md) 说明本地存储、图片传输和更新检查。在“偏好设置 → 存储”可关闭默认开启的自动更新。手动检查位于“关于 Folby”。
- [发布与复测](docs/RELEASING.md) 说明跨平台工作流、密钥管理和安装测试。

## 许可

Copyright (c) 2026 Folby contributors

Folby 采用 [GNU 通用公共许可证第 3 版](LICENSE)（仅限第 3 版，`GPL-3.0-only`）。此前按 [MIT 许可证](LICENSE-MIT) 发布的版本仍适用原许可。

第三方组件和字体的许可见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。标志及示例插图的来源见[视觉资产说明](docs/ARTWORK.md)。

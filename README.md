# Folby · 栖页

**写好一篇，连图交稿。** Folby 是一款本地优先的桌面 Markdown 编辑器，用 Rust、Tauri 和 CodeMirror 构建。支持简体中文、English 和日本語。无需注册，文稿、草稿与历史保存在自己的设备上。

[简体中文](docs/GUIDE.md) · [English](docs/GUIDE.en.md) · [日本語](docs/GUIDE.ja.md) · [更新记录](CHANGELOG.md)

![Folby 在 Windows 上编辑含插图的 Markdown 文章](docs/screenshots/windows-light.png)

## 写作与交稿

- 实时排版和源码模式共享选区与撤销历史。大纲可以折叠、定位和移动整个章节。
- 版本历史支持逐段对比，勾选需要找回的内容，其他修改留在原处。
- 发稿检查定位丢失的插图、失效的标题链接、未闭合的代码围栏和无法渲染的图表。
- 连图打包将文稿和可用的本地配图放进一个 ZIP，仅调整副本的图片路径。
- 支持代码高亮、KaTeX 公式、离线 Mermaid 图表、独立 HTML 和系统打印。网络图片需主动加载，图床支持本地 PicGo 和 HTTPS multipart 接口。

首次打开可按 F1 阅读内置指南。按 `Ctrl + /` 切换源码模式。在实时排版模式下输入 `| 名称 | 说明 |` 后按 Enter 建表。在空行输入 `/` 插入内容块，按 `Ctrl + Shift + P` 打开命令面板，按 `Ctrl + Shift + J` 检查文稿。macOS 上大部分快捷键使用 ⌘ 替代 Ctrl。

## 从源码运行

准备 Git、Node.js 24、npm、稳定版 Rust 和 [Tauri 的平台构建依赖](https://v2.tauri.app/start/prerequisites/)。在仓库根目录执行以下命令。

```sh
npm ci
npm run desktop
```

单独启动 `npm run dev` 使用仅供开发的内存文件系统，刷新网页会清空模拟文稿。需要读写真实文件时请启动桌面程序。

| 平台 | 构建方式 |
| --- | --- |
| Windows x64 | 安装 Visual Studio C++ 桌面工具、Windows SDK 和 WebView2 后运行 `npm run package`。安装程序输出到 `src-tauri/target/release/bundle/nsis/`。 |
| Linux x86-64 | 安装 GTK 3、WebKitGTK 4.1 等依赖，使用 `python3 scripts/linux/build.py` 生成 deb 包，详见 [Linux 说明](docs/LINUX.md)。 |
| macOS 13.3+ | 安装 Xcode 命令行工具，在 Mac 上执行 `npx tauri build --bundles app,dmg`。签名、公证和实机验证需要单独完成。 |

Windows 也可通过 GNU 工具链构建。安装 `stable-x86_64-pc-windows-gnu` 并把 WinLibs 的 x64 UCRT 编译器解压到 `.dev/mingw64/`，使 `.dev/mingw64/bin/gcc.exe` 存在。执行 `.\scripts\with-gnu.ps1 package`。便携运行时需保留配套的 WebView2 加载器。

Linux 命令名 `qiye`、应用标识和便携版 `QiyeData` 目录沿用早期版本约定，以保留用户设置和历史。安装包按当前用户注册，切换版本前请先保存文稿并退出程序。

Windows 1.1.2 起，交互式卸载需要再次确认才会清除应用数据。示例笔记本、恢复草稿和历史版本都在应用数据目录中。升级前请将重要原稿保存在独立的文档目录。安装、覆盖升级、卸载测试及可选代码签名详见[分发验证](docs/TESTING.md#分发验证)。

## 参与开发

- `src/editor/` 负责 Markdown 编辑、视口渲染、表格与输入法。
- `src-tauri/src/` 负责文件授权、原子保存、草稿、备份、图片和系统集成。
- `src/session.ts` 管理标签、切换和并发保存。文稿统计和大纲计算在 `src/analysis.ts`。
- `src/preflight/`、`src/publish/` 与 `src/revisions/` 分别处理发稿检查、导出和版本比较。

贡献前请阅读[测试指南](docs/TESTING.md)。[桌面构建工作流](.github/workflows/desktop.yml)用于在三个平台验证并打包。提交问题时请附上系统、应用版本、最小复现文稿和预期结果，移除私人路径、原图及访问令牌。

## 许可

Folby 源码使用 [MIT 许可证](LICENSE)。第三方组件和字体的许可见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。标志及示例插图的来源见[视觉资产说明](docs/ARTWORK.md)。

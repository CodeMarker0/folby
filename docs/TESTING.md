# 测试指南

在项目根目录运行。浏览器测试使用隔离的内存文件系统，桌面集成测试使用真实程序和合成文稿。测试数据与截图不随源码提交。

## 语言包

新增语言时，在 `src-tauri/languages.json` 登记语言标签、名称和独立的示例目录，在 `src-tauri/locales` 与 `src-tauri/notebooks` 添加对应的词典、示例和 F1 指南。同步更新 Windows 安装语言和 `nsis/translations.nsh`。原生菜单和对话框复用词典，构建时按 `native-labels.json` 提取。

- `npm test -- tests/i18n.test.ts` 检查词条、文件名、参数、数量形式、错误提示与安装程序文案。
- `npm run e2e -- tests/languages.spec.ts tests/regions.spec.ts` 检查地区匹配、首次启动、指南、窄窗口、光标、撤销与重启。
- 在 Windows 上先运行 `scripts/windows-qa.ps1`，再以输出的隔离目录运行 `node scripts/windows-languages.mjs <bin>`，检查打包后的词典和 Rust 写入的示例。

## 窗口、查找与打印

- `npm run e2e -- tests/reading-modes.spec.ts tests/search-rendering.spec.ts tests/print-shortcut.spec.ts` 验证长段落、跨屏表格定位、查找替换、输入法和快捷键。
- Windows 先运行 `scripts/windows-qa.ps1`，后续以其输出的隔离目录替换 `<bin>`。
- `node scripts/windows-window.mjs <bin>` 测试普通窗口、最大化、最小化和全屏后的恢复，以及显示器不可用时的回退。
- `node scripts/windows-print.mjs <bin>` 需要 PowerShell 7 及中文或英文打印界面。验证打印机控件后取消，避免向默认打印机提交任务。另用 `node scripts/windows-pdf.mjs <bin>` 检查原生 PDF 导出。

## 基础检查

```sh
npm ci
npm run build
npm test
npm run e2e
cargo fmt --manifest-path src-tauri/Cargo.toml --all --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --lib
python scripts/test_release.py
python scripts/test_tag_release.py
```

交互测试默认使用本机 Chrome。在 CI 环境下先运行 `npx playwright install chromium`。测试服务独占回环端口 15303，WebKit 使用 15304。先用 `npx playwright install webkit` 安装 WebKit，然后设置 `FOLBY_WEBKIT=1` 再运行全套。Chromium 用 CDP 驱动组合输入，WebKit 在实际焦点、原生选区和 DOM 上回放组合及输入事件。系统候选窗、输入法进程、键盘布局和面板位置要另行实测。

## 桌面与输入法

在配置好 Windows 构建工具后，运行 `.\scripts\windows-qa.ps1` 会创建单独的应用标识，在临时目录运行测试副本。脚本核对键入表头并回车、撤销重做、表格内引用、源码快捷键与标题排版，最后保存并重新打开带 BOM 和 CRLF 的中文路径文稿。可以把脚本输出的 `bin` 目录作为下列 Node.js 命令的第一个位置参数，用于其他测试。

Windows 原生脚本在临时目录内复制程序并使用独立的 WebView2 配置。桌面程序具有单实例行为。先完整退出日常使用的 Folby，或使用应用标识不同的专用测试构建。不要在存有个人文稿的目录执行安装、卸载或异常中断测试。

```powershell
node scripts/windows-editing.mjs
node scripts/windows-writing.mjs
node scripts/windows-images.mjs
node scripts/windows-media.mjs
python scripts/test_nsis_registration.py
node scripts/windows-bundle.mjs
node scripts/windows-large.mjs
node scripts/windows-ime-boundary.mjs src-tauri/target/release 0
node scripts/windows-ime-boundary.mjs src-tauri/target/release 9
```

自动化组合输入可以复核选区、提交、取消、焦点与撤销边界。仍需用真实输入法验证候选窗和平台快捷键。Linux 的 Xvfb、IBus、Fcitx5 和崩溃恢复测试见 [Linux 说明](LINUX.md)。

`windows-media.mjs` 校验表格中的本地及内嵌图片、公式、行号和文末续写。在隔离构建目录参数之后加 `--online` 可实测本仓库 HTTPS 样图的自动加载。`test_nsis_registration.py` 需要 Windows 和 NSIS，在独立临时注册表项中验证首次登记失败、回滚和重试。

比较多标签内存时，将 `FOLBY_SOAK_ROUNDS` 设为相同轮数，`FOLBY_SOAK_PAUSE` 设为相同的轮间毫秒数，`FOLBY_LARGE_SECTIONS` 控制最大文稿的章节数。用 `node scripts/windows-marathon.mjs <bin>` 跑六标签测试，用 `node scripts/windows-tabs-memory.mjs <bin>` 验证 24 个台前和后台文稿的重做、保存及精确字节。脚本在各自的隔离目录保留测量记录。比较同一阶段的进程树私有内存、JavaScript 堆、输入及保存延迟。手动触发垃圾回收后的值仅用于评估仍被引用的对象。

修改文件与图片功能时，请核对 UTF-8 BOM、换行、含空格及非 ASCII 的路径、磁盘冲突和另存为。图床联调使用专用的环回接收端，不要提交真实凭据、原图或含隐私的跟踪记录。

## 分发验证

构建 Windows 安装包后，运行以下命令从 Git 当前提交整理源码、安装程序、便携 ZIP、三语离线手册和 SHA-256 清单。若使用 Linux 构建脚本生成了同版本 deb，可将其放进相同目录一并核验。构建和校验使用同一份源代码和构建目录。

```powershell
.\scripts\release.ps1 -Destination release
python scripts/verify-release.py release
node scripts/check-manual.mjs release
```

验证便携包可使用 `scripts/windows-portable-test.ps1 -Archive <便携包路径>`。在没有安装 Folby 的独立测试账户中运行 `scripts/windows-install-test.ps1 -Installer <安装包路径>`，可核对正式产品名、打开方式和程序文件，并验证卸载结果。校验工具还会在不执行安装程序的情况下读取 NSIS 固实 LZMA 数据，检查 CRC、应用程序、加载器和许可文件。修改分发格式时须同步更新对应测试。

### 在已有安装的 Windows 电脑上验证升级

下列流程需要 PowerShell 7、Windows x64、WebView2、Rust、Node.js、已运行 `npm ci` 的完整 Git 仓库和两个可信提交。旧版使用 1.1.2 提交。两个版本均在 `.dev` 内从 Git 归档构建，未提交改动不会参与。构建会执行相应提交中的 npm 和 Cargo 脚本，请先确认源码可信。

```powershell
$run = [guid]::NewGuid().ToString('N').Substring(0,16)
$current = (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
.\scripts\windows-stage.ps1 -RunId $run -Revision '74e1056','HEAD'
.\scripts\windows-lifecycle.ps1 -RunId $run -Versions '1.1.2',$current
.\scripts\windows-lifecycle.ps1 -RunId $run -Versions $current
```

每个批次都有独立的产品名、单实例标识、AppData、文件扩展名和安装目录。测试用真实的当前用户安装器安装到含中文和空格的路径。它会在测试实例中修改示例文稿、生成历史和两份草稿、强制中断该实例，再检查恢复、修复安装、运行中拦截、卸载保留文件、重装和明确清除数据。脚本还检查另一程序的模拟文件关联。失败时保留当前批次现场，请勿拿正式程序的卸载器清理。向导二次确认须另行检查，在每种安装语言下分别勾选删除数据并验证默认按钮是“否”。

1.1.2 及以后的 NSIS 安装器和卸载器使用与单实例插件一致的会话互斥量。在测试窗口打开时，静默更新和直接执行的卸载操作应返回退出码 2。升级单实例插件时应复测。在受管部署中，静默卸载的 `/DELETEAPPDATA` 会清空本地数据，无交互确认。仅在已经备份且明确需要清空的情况下使用。

### Windows 发布签名

普通构建不使用私钥。需要发布签名时，请准备当前用户个人证书库中的有效代码签名证书及对应私钥、Windows SDK 的 `signtool.exe` 和签发方支持的 HTTPS RFC 3161 时间戳地址。将 SDK 的 x64 工具目录加入 PATH。按[官方 Tauri 配置](https://v2.tauri.app/distribute/sign/windows/)和 [Microsoft SignTool 文档](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)配置本地环境。在专用的签名环境内对已审查的提交执行以下命令。

```powershell
.\scripts\windows-sign.ps1 -Thumbprint $env:FOLBY_SIGNING_THUMBPRINT -TimestampUrl $env:FOLBY_TIMESTAMP_URL
```

脚本在构建前检查指纹、私钥、有效期和证书链，通过 Tauri 配置 SHA-256 与时间戳，再用 Windows 验证安装包和便携版的签名、发布者和时间戳。失败时停止分发。签名完成后再整理发布目录、生成校验和，并用独立账户实装验证主程序和卸载器。用私钥签名前请更新用户手册中的签名状态。签名密钥、证书包、密码和服务令牌不进入仓库。

使用普通未签名构建执行 `scripts/windows-sign-test.ps1` 可离线测试五个拒绝条件，并检查 Windows 能否回读临时证书签署的安装包和便携主程序副本。测试密钥仅存在于本次进程，脚本不修改信任库。副本位于 `.dev`，没有受信任的发布者身份，不用于分发。

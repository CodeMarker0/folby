# 测试指南

在项目根目录运行。浏览器测试使用隔离的内存文件系统，桌面集成测试使用真实程序和合成文稿。测试数据与截图不随源码提交。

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
```

交互测试默认使用本机 Chrome。在 CI 环境下先运行 `npx playwright install chromium`。测试服务独占回环端口 15303，WebKit 使用 15304。部分输入法用例需要 Chromium 的 CDP 接口。运行 WebKit 子集时，请先用 `npx playwright install webkit` 安装对应引擎。

## 桌面与输入法

在配置好 Windows 构建工具后，运行 `.\scripts\windows-qa.ps1` 会创建单独的应用标识，在临时目录运行测试副本。脚本核对键入表头并回车、撤销重做、表格内引用、源码快捷键与标题排版，最后保存并重新打开带 BOM 和 CRLF 的中文路径文稿。可以把脚本输出的 `bin` 目录作为下列 Node.js 命令的第一个位置参数，用于其他测试。

Windows 原生脚本在临时目录内复制程序并使用独立的 WebView2 配置。桌面程序具有单实例行为。先完整退出日常使用的 Folby，或使用应用标识不同的专用测试构建。不要在存有个人文稿的目录执行安装、卸载或异常中断测试。

```powershell
node scripts/windows-editing.mjs
node scripts/windows-writing.mjs
node scripts/windows-images.mjs
node scripts/windows-bundle.mjs
node scripts/windows-large.mjs
node scripts/windows-ime-boundary.mjs src-tauri/target/release 0
node scripts/windows-ime-boundary.mjs src-tauri/target/release 9
```

自动化组合输入可以复核选区、提交、取消、焦点与撤销边界。仍需用真实输入法验证候选窗和平台快捷键。Linux 的 Xvfb、IBus、Fcitx5 和崩溃恢复测试见 [Linux 说明](LINUX.md)。

修改文件与图片功能时，请核对 UTF-8 BOM、换行、含空格及非 ASCII 的路径、磁盘冲突和另存为。图床联调使用专用的环回接收端，不要提交真实凭据、原图或含隐私的跟踪记录。

## 分发验证

构建 Windows 安装包后，运行以下命令从 Git 当前提交整理源码、安装程序、便携 ZIP、三语离线手册和 SHA-256 清单。若使用 Linux 构建脚本生成了同版本 deb，可将其放进相同目录一并核验。构建和校验使用同一份源代码和构建目录。

```powershell
.\scripts\release.ps1 -Destination release
python scripts/verify-release.py release
node scripts/check-manual.mjs release
```

验证便携包可使用 `scripts/windows-portable-test.ps1 -Archive <便携包路径>`。安装和卸载测试请使用没有已安装版本的独立账户。对外发布前，仍需逐平台验证签名、安装、升级和数据恢复。

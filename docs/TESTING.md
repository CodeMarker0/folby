# 测试指南

在仓库根目录运行。浏览器测试使用内存文件系统。桌面测试用临时目录中的合成文稿。请勿提交真实文稿、凭据、截图中的私人路径或调试日志。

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
python scripts/test_store.py
python scripts/test_submit_store.py
```

Playwright 默认使用本机 Chrome（端口 15303）。CI 需先运行 `npx playwright install chromium`。用 `npx playwright install webkit` 安装 WebKit，设置环境变量 `FOLBY_WEBKIT=1` 后重跑（端口 15304）。

| 改动 | 重点检查 |
| --- | --- |
| 编辑、输入法 | `tests/editor.spec.ts`、`tests/editor-fences.spec.ts`。覆盖预编辑、提交、取消和撤销。系统候选窗和键盘布局需另行实测。 |
| 阅读和导航 | `tests/manuscript.test.ts`、`tests/outline.spec.ts`、`tests/reading-modes.spec.ts`、`tests/search-rendering.spec.ts`、`tests/diagram.spec.ts`。检查长文双向滚动、标题定位、模式切换和图表高度。 |
| 多语言 | `tests/i18n.test.ts` 检查词条、占位符、复数和安装程序文案。`tests/languages.spec.ts` 和 `tests/regions.spec.ts` 覆盖系统语言、入门指南和窄窗口。 |
| 文件和图片 | 检查 BOM、换行、多语言路径、磁盘冲突和另存为。图床测试使用专用的本机接收端。 |

新增语言时，在 `src-tauri/languages.json` 登记语言、名称和示例目录，在 `src-tauri/locales/`、`src-tauri/notebooks/` 添加词典、示例和 F1 指南。同步更新 Windows 安装语言和 `src-tauri/nsis/translations.nsh`。原生菜单和对话框按 `native-labels.json` 提取。中英日界面词条在 `src/locales/` 按功能分组，每个键只定义一次。

## 压力测试

`node tests/editor.soak.mjs --duration 3600 --seed 1181` 在独立 Chromium 页面中随机编辑中文、表格、长文和图表，逐次对比正文、增量回调与撤销历史。用 `--help` 查看参数。固定种子可复现输入序列，短时运行可能未覆盖全部文稿类型。

日志位于 `.dev/ime/soak-*.jsonl`。比较预热后多个样本的 JS 堆、节点、事件监听器、Worker 和图表 URL。垃圾回收后的页面堆不能代表整个桌面应用的工作集。

## Windows 桌面验证

执行 `.\scripts\windows-qa.ps1` 构建带独立应用标识的测试副本。脚本会先运行 `windows-editing.mjs`，验证输入表头、编辑引用、撤销重做、切换源码以及中文路径文稿的保存重开。

下表以 `node scripts/脚本名.mjs <bin>` 运行，`<bin>` 使用上一步输出的隔离目录。普通安装版和便携版共用单实例标识，直接测试发行文件前要退出日常使用的 Folby。

| 脚本 | 用途 |
| --- | --- |
| `windows-smoke`、`windows-writing`、`windows-languages` | 桌面启动、草稿恢复、系统打开方式、语言切换和示例 |
| `windows-images`、`windows-media`、`windows-bundle` | 图片、表格、公式和连图打包。`windows-media` 追加 `--online` 可验证 HTTPS 样图。 |
| `windows-window`、`windows-print`、`windows-pdf` | 窗口恢复、系统打印和 PDF。打印检查使用 PowerShell 7 及中英文界面，打开后取消。PDF 检查需 Python 的 pypdf。 |
| `windows-large`、`windows-ime-boundary` | 大文稿保存、冲突恢复与组合输入。后者在目录后分别追加 `0` 和 `9` 两次运行。 |
| `windows-tabs-memory`、`profile-tabs` | 24 个标签的撤销、重做和逐字节保存，以及跨启动会话恢复 |
| `windows-marathon` | 持续轮换 6 份文稿，测试中文输入、撤销、切换、保存和内存占用 |
| `product-shots` | 在独立 WebView2 中截取手册插图。更新前检查尺寸、文件名和快捷键。 |

比较性能时固定 `FOLBY_SOAK_ROUNDS`、`FOLBY_SOAK_PAUSE`（轮间毫秒数）和 `FOLBY_LARGE_SECTIONS`（最长文稿章节数）。不限轮次时用 `FOLBY_SOAK_MINUTES` 设定时长。`FOLBY_PROBE_LOW=1` 在编辑测量结束后另测 WebView2 低内存模式。用 `node scripts/check-marathon.mjs <endurance.json>` 复核记录。

## 分发验证

使用同一提交和构建目录整理 Windows 发行文件，校验安装包、便携 ZIP、源码、三语离线手册和 SHA-256。可将同版本 deb 放进相同目录一并核验。Linux 的打包、桌面、中文输入法与恢复测试见 [Linux 说明](LINUX.md)。商店包见 [Microsoft Store 构建](STORE.md)。

```powershell
.\scripts\release.ps1 -Destination release
python scripts/verify-release.py release
node scripts/check-manual.mjs release
```

`windows-portable-test.ps1 -Archive <便携包路径>` 验证便携包。在未安装 Folby 的独立账户中，用 `windows-install-test.ps1 -Installer <安装包路径>` 验证安装、文件关联和卸载。`python scripts/test_nsis_registration.py` 使用 NSIS 和临时注册表项检查登记失败、回滚与重试。

### 升级与回滚

在独立 Windows x64 或 ARM64 测试账户中，使用 PowerShell 7 和两个可信 Git 版本。下例从 v1.1.6 升级到当前提交，再单测重装。需要 WebView2、Rust、Node.js 以及完整的 Git 仓库。构建脚本会在 `.dev` 内执行指定提交的 npm 与 Cargo 脚本，未提交的改动不参与。

```powershell
$run = [guid]::NewGuid().ToString('N').Substring(0,16)
$current = (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
.\scripts\windows-stage.ps1 -RunId $run -Revision 'v1.1.6','HEAD'
.\scripts\windows-lifecycle.ps1 -RunId $run -Versions '1.1.6',$current
.\scripts\windows-lifecycle.ps1 -RunId $run -Versions $current
```

每批测试使用独立的产品名、单实例标识、数据目录、文件扩展名和安装位置。检查运行中拦截、旧版卸载、重启、草稿和历史恢复、重装、卸载及清理。失败时保留测试目录，不要用正式卸载器清理它。退出码和故障注入方法见 [NSIS 说明](../src-tauri/nsis/README.md)。

交互卸载时逐种语言确认“删除应用程序数据”的二次确认默认选择“否”。静默卸载的 `/DELETEAPPDATA` 会直接清空本地数据，仅在备份后的隔离环境中使用。

### Windows 发布签名

普通构建不使用私钥。需要发布签名时，请准备当前用户个人证书库中的有效代码签名证书及对应私钥、Windows SDK 的 `signtool.exe` 和签发方支持的 HTTPS RFC 3161 时间戳地址。将 SDK 中适合本机的工具目录加入 PATH。按[官方 Tauri 配置](https://v2.tauri.app/distribute/sign/windows/)和 [Microsoft SignTool 文档](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)配置本地环境。在专用的签名环境内对已审查的提交执行以下命令。

```powershell
.\scripts\windows-sign.ps1 -Thumbprint $env:FOLBY_SIGNING_THUMBPRINT -TimestampUrl $env:FOLBY_TIMESTAMP_URL
```

脚本在构建前检查指纹、私钥、有效期和证书链，通过 Tauri 配置 SHA-256 与时间戳，再用 Windows 验证安装包和便携版的签名、发布者和时间戳。失败时停止分发。签名完成后再整理发布目录、生成校验和，并用独立账户实装验证主程序和卸载器。用私钥签名前请更新用户手册中的签名状态。签名密钥、证书包、密码和服务令牌不进入仓库。

使用普通未签名构建执行 `scripts/windows-sign-test.ps1` 可离线测试五个拒绝条件，并检查 Windows 能否回读临时证书签署的安装包和便携主程序副本。测试密钥仅存在于本次进程，脚本不修改信任库。副本位于 `.dev`，没有受信任的发布者身份，不用于分发。

# Folby Linux 版

## 安装与启动

从发行目录安装与本机架构相符的 Debian 包。以下命令以 Ubuntu 22.04 x86-64 为例。Folby（栖页）沿用 `qiye` 包名、命令和应用数据目录，方便从旧版升级。

```bash
sudo apt install ./release/Folby_1.1.4-rc.2_amd64.deb
qiye
```

安装后也可在桌面应用列表中搜索「栖页」或「Folby」。选择 Markdown 文件的「打开方式」即可使用栖页，不会强制修改默认编辑器。命令行接收多个文稿路径和文件夹路径，空格用引号包住。

```bash
qiye "$HOME/Documents/阅读 计划.md" "$HOME/Documents/笔记"
```

- 正常使用需要图形桌面、会话 D-Bus 和可用的桌面门户。建议用系统包管理器安装，自动补齐 WebKitGTK 4.1、GTK 3 和文件对话框依赖。
- 配置、历史与恢复草稿默认存放于 `~/.local/share/studio.qiye.writer/`。如已设置 `XDG_DATA_HOME`，则使用该目录下的 `studio.qiye.writer/`。文稿仍在自己的文件夹里。
- 中文显示为方框时，请安装 `fonts-noto-cjk` 后重新打开应用。
- 卸载可运行 `sudo apt remove qiye`。该操作保留文稿以及个人数据。

### 验证软件包升级

在不使用 sudo 的测试账户中运行以下命令。路径顺序为旧版、新版。仅传入本地可信的 Folby 包。

```sh
python3 scripts/linux/lifecycle.py release/Folby_1.1.0_amd64.deb release/Folby_1.1.4-rc.2_amd64.deb
apt-get --simulate install ./release/Folby_1.1.4-rc.2_amd64.deb
```

脚本使用临时安装根目录、日志和 dpkg 数据库，核对每一版解包后的版本号、文件清单、桌面入口，以及移除后中文路径文稿是否保持原样。此过程不配置系统依赖。用 APT 模拟检查依赖解析，再按下文的桌面测试验证运行时。

## 从源码构建

准备稳定版 Rust、Node.js 22.12 或更新版本、npm 和 Python 3.10 或更新版本。Ubuntu 22.04 的构建依赖可用以下命令安装。

```bash
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev \
  libdbus-1-dev libwayland-dev librsvg2-dev libssl-dev \
  desktop-file-utils dpkg-dev
```

在项目根目录执行以下命令。脚本使用 Cargo 锁文件和 Tauri 自定义协议把 Vite 生产资源编入本机程序，再由 `dpkg-deb` 生成软件包。默认并行度是两个编译任务，可用 `CARGO_BUILD_JOBS` 调整。

```bash
npm ci
npm test
cargo test --manifest-path src-tauri/Cargo.toml --locked -j 2
python3 scripts/linux/build.py
```

输出路径为 `release/Folby_<版本>_<架构>.deb`。若已有同一版本验证过的 `dist/`，可以运行 `python3 scripts/linux/build.py --use-dist` 复用页面资源。保留仓库根目录的 `THIRD_PARTY_NOTICES.txt`，打包时会把它和本文档安装到 `/usr/share/doc/qiye/`。WSL 构建建议放在 Linux 文件系统内。为每个操作系统分别准备 `node_modules/` 和 `src-tauri/target/`。

## 验证软件包

以下检查在解包目录内运行，使用隔离的临时用户目录、D-Bus 会话和 Xvfb 显示服务。脚本会核对包内文件校验值和共享库，打开包含中文与空格的临时路径，切换源码、输入、粘贴、保存，逐字节核对 UTF-8 BOM 与 CRLF 换行，再从命令行打开第二篇文稿，确认复用原窗口。运行前需装好应用运行时依赖。

```bash
sudo apt install xvfb xauth xdotool xclip dbus
bash scripts/linux/smoke.sh release/Folby_1.1.4-rc.2_amd64.deb
```

短文测试还会粘贴包内 PNG，核对文稿中仅生成一个相对引用、图片内容与原图一致，并检查撤销后文稿的每一个字节。Folby 包还会检查新文件名的 `folby-` 前缀和内容摘要。界面语言默认设为简体中文。设置 `FOLBY_SMOKE_LANGUAGE` 为 `zh-CN`、`zh-TW`、`en`、`ja`、`ko`、`de`、`es`、`fr`、`pt-BR` 或 `ru`，可在对应语言界面重复测试。新增的七种语言会额外核对 F1 指南的窗口标题。如需保存截图，安装 `python3-pil`，运行时指定 `FOLBY_SMOKE_SCREENSHOT=/tmp/folby-linux.png`。脚本只捕获测试专用虚拟显示器。

脚本可用环境变量切换长文样本。旧的 `QIYE_SMOKE_*` 参数仍然可用，同时设置时优先采用 `FOLBY_SMOKE_*`。长文测试会跳到文末连续输入，并在粘贴完成 150 毫秒后触发保存。计时包含按键派发、主线程排队及约 20 毫秒粒度的磁盘轮询，因此只适合在相同环境下比较交互延迟。

```bash
FOLBY_SMOKE_DOC=long bash scripts/linux/smoke.sh release/Folby_1.1.4-rc.2_amd64.deb
FOLBY_SMOKE_DOC=dense FOLBY_SMOKE_LIVE=1 bash scripts/linux/smoke.sh release/Folby_1.1.4-rc.2_amd64.deb
FOLBY_SMOKE_DOC=binary bash scripts/linux/smoke.sh release/Folby_1.1.4-rc.2_amd64.deb
```

要对比新旧版本，准备两份本机可运行的包，使用以下命令。脚本按轮次交替安排新旧版本的顺序，每次只运行一个实例。在标准输出中记录软件包和包内 ELF 程序的 SHA-256、各次数据与中位数。运行进度写入标准错误。

```bash
python3 scripts/linux/benchmark.py release/Folby_1.1.4-rc.2_amd64.deb \
  --compare release/Qiye_1.0.0_amd64.deb --rounds 3 \
  --cases small long dense dense-live binary binary-live > linux-results.json
```

### 中文输入法与连续编辑

系统已安装 IBus 的 libpinyin 引擎和 GTK 3 输入模块时，可使用 `FOLBY_SMOKE_IME=ibus`。也可安装 Fcitx5 的拼音引擎、经典界面及 GTK 3 输入模块后选用 `fcitx5`。每轮在测试桌面中启动独立的输入法进程和新配置。脚本会检验候选提交、取消后保留选区内容、第二候选换词、跨粗体标记替换和单步撤销。

```bash
pkg=release/Folby_1.1.4-rc.2_amd64.deb
FOLBY_SMOKE_IME=ibus bash scripts/linux/smoke.sh "$pkg"
FOLBY_SMOKE_IME=fcitx5 bash scripts/linux/smoke.sh "$pkg"
FOLBY_SMOKE_IME=ibus FOLBY_SMOKE_DURATION=2400 bash scripts/linux/smoke.sh "$pkg"
```

最后一条命令在同一应用进程中连续编辑约 40 分钟。脚本每轮切换短文和包含 14,000 个二级标题的长文，每两轮切换排版与源码模式，交替执行拼音输入、取消、粘贴与保存，每五轮加测一次撤销和重做。所有保存均与预期 UTF-8 字节逐一比对。日志包含 WebKit 网页进程标识、文件描述符数、进程树 PSS 与保存观察延迟。时长按秒填写，范围为 15 到 7,200。计时结束后会完成当前一轮。

另设 `FOLBY_SMOKE_SETTLE=30` 可在连续编辑结束后测量空闲内存。脚本先保留两个标签，静置 30 秒，采样一次。随后关闭长文，再静置相同时间并采样。连续编辑测试需要允许读取测试进程的 `/proc/<pid>/smaps_rollup` 和 `/proc/<pid>/fd`。

设置 `FOLBY_SMOKE_BINARY=1` 后，长文会在每节添加英文和表情符号。示例以相同的 14,000 个二级标题生成 1,890,039 字节的文件。解码 BOM 与 CRLF 后，正文含 1,274,025 个 UTF-16 代码单元，超过二进制写入的切换阈值。

```bash
pkg=release/Folby_1.1.4-rc.2_amd64.deb
log=$(mktemp)
FOLBY_SMOKE_IME=ibus FOLBY_SMOKE_DURATION=6000 FOLBY_SMOKE_SETTLE=30 FOLBY_SMOKE_BINARY=1 \
  bash scripts/linux/smoke.sh "$pkg" > "$log"
python3 scripts/linux/report.py "$pkg" "$log" > linux-session.json
```

报告脚本先校验软件包摘要、采样连续性和保存次数，再复算各项统计值。输出只保留测试参数、逐轮数值和包内 ELF 程序的 SHA-256，不包含文件路径、进程标识和桌面日志。`fields` 给出各列含义，`samples` 每行对应一轮，`save_ms` 包含该轮所有保存的观察时间。

对照测试可以另设 `FOLBY_SMOKE_CONTROL=1`，将 14,000 个二级标题的 `##` 替换为普通文本 `xx`，正文长度和行数保持不变。报告中的 `dense` 代表长文标签，`section_headings` 为其中二级标题数。设置 `FOLBY_SMOKE_LINGER=480` 会在关闭长文的首次空闲采样后再等待 8 分钟，每分钟追加一次读数，不强制垃圾回收。

要复测两小时对照，保留 `FOLBY_SMOKE_BINARY=1` 与 `FOLBY_SMOKE_IME=ibus`，将 `FOLBY_SMOKE_DURATION` 改为 7200、`FOLBY_SMOKE_SETTLE` 改为 60，并加入 `FOLBY_SMOKE_LINGER=480`。第一组保留标题，第二组设置 `FOLBY_SMOKE_CONTROL=1`。给两组分配不同的日志文件，每组都需要独立的测试桌面。

### 异常中断与恢复

恢复测试创建一篇临时文稿，输入含中文、日文和表情符号的内容。脚本等待本机草稿落盘，强制终止它启动的测试子进程，随后在相同临时配置下重启。第二条命令在重启前模拟另一程序修改文稿。

```bash
pkg=release/Folby_1.1.4-rc.2_amd64.deb
FOLBY_SMOKE_RECOVERY=restart bash scripts/linux/smoke.sh "$pkg"
FOLBY_SMOKE_RECOVERY=conflict bash scripts/linux/smoke.sh "$pkg"
FOLBY_SMOKE_BINARY=1 FOLBY_SMOKE_RECOVERY=restart bash scripts/linux/smoke.sh "$pkg"
FOLBY_SMOKE_BINARY=1 FOLBY_SMOKE_RECOVERY=conflict bash scripts/linux/smoke.sh "$pkg"
```

# Folby Linux 版

## 安装与启动

以下命令以 Ubuntu 22.04 x86-64 为例。升级前先保存个人文稿并备份数据。1.1.4 及更早版本的包名和数据目录不同，旧包可用系统软件管理器单独卸载。

```bash
sudo apt install ./release/Folby_1.2.0-rc.1_amd64.deb
folby
```

安装后可在桌面应用列表中搜索 Folby，也可以用“打开方式”关联文稿。命令行可接收多个文稿或文件夹路径，含空格的路径用引号包住。

```bash
folby "$HOME/Documents/阅读 计划.md" "$HOME/Documents/笔记"
```

- 正常使用需要图形桌面、会话 D-Bus 和可用的桌面门户。建议用系统包管理器安装，自动补齐 WebKitGTK 4.1、GTK 3 和文件对话框依赖。
- 配置、历史与恢复草稿默认存放于 `~/.local/share/studio.folby.writer/`。如已设置 `XDG_DATA_HOME`，则使用该目录下的 `studio.folby.writer/`。文稿仍在自己的文件夹里。
- 中文显示为方框时，请安装 `fonts-noto-cjk` 后重新打开应用。
- 卸载可运行 `sudo apt remove folby`。该操作保留文稿以及个人数据。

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

输出路径为 `release/Folby_<版本>_<架构>.deb`。若已有同一版本验证过的 `dist/`，可以运行 `python3 scripts/linux/build.py --use-dist` 复用页面资源。保留仓库根目录的 `THIRD_PARTY_NOTICES.txt`，打包时会把它和本文档安装到 `/usr/share/doc/folby/`。WSL 构建建议放在 Linux 文件系统内。为每个操作系统分别准备 `node_modules/` 和 `src-tauri/target/`。

## 验证软件包

在非 root 测试账户中运行。生命周期脚本使用临时安装目录及 dpkg 数据库，核对文件清单、桌面入口和卸载后的用户文稿。验证升级时，按从旧到新的顺序传入两个可信的 deb。用 APT 模拟安装检查依赖。

```bash
pkg=release/Folby_1.2.0-rc.1_amd64.deb
python3 scripts/linux/lifecycle.py "$pkg"
apt-get --simulate install "./$pkg"
sudo apt install xvfb xauth xdotool xclip dbus
bash scripts/linux/smoke.sh "$pkg"
```

桌面测试在隔离的用户目录、D-Bus 和 Xvfb 会话内运行。它校验包内文件、共享库、中文路径、BOM 和 CRLF、图片粘贴与撤销、保存和单实例打开。以下环境变量可组合使用。

| 变量 | 选项 |
| --- | --- |
| `FOLBY_SMOKE_DOC` | `small`、`long`、`dense`、`binary` 或 `control`。`FOLBY_SMOKE_LIVE=1` 启用实时排版。 |
| `FOLBY_SMOKE_LANGUAGE` | 应用支持的语言标签，默认 `zh-CN`。 |
| `FOLBY_SMOKE_SCREENSHOT` | 虚拟桌面截图路径，需安装 `python3-pil`。 |
| `FOLBY_SMOKE_RECOVERY` | `restart` 模拟异常中断，`conflict` 还会在重启前修改磁盘文稿。可以配合 `FOLBY_SMOKE_BINARY=1` 测试大文稿。 |

比较两个版本时，运行 `python3 scripts/linux/benchmark.py "$pkg" --compare "$old_pkg" --rounds 3`，其中 `old_pkg` 指向旧包。脚本交替运行两版并记录 SHA-256 与中位数。计时包含键盘事件、应用处理及磁盘轮询，适合在同一环境下对比。

### 中文输入法与连续编辑

先安装 GTK 3 输入模块和 IBus 的 libpinyin，或 Fcitx5 的拼音引擎与经典界面。测试覆盖候选提交、取消选区、第二候选、跨标记替换和撤销。恢复测试与输入法测试分开运行。

```bash
FOLBY_SMOKE_IME=ibus bash scripts/linux/smoke.sh "$pkg"
FOLBY_SMOKE_IME=fcitx5 bash scripts/linux/smoke.sh "$pkg"

log=$(mktemp)
FOLBY_SMOKE_IME=ibus FOLBY_SMOKE_DURATION=2400 FOLBY_SMOKE_SETTLE=30 FOLBY_SMOKE_BINARY=1 \
  bash scripts/linux/smoke.sh "$pkg" > "$log"
python3 scripts/linux/report.py "$pkg" "$log" > linux-session.json
```

`FOLBY_SMOKE_DURATION` 指定持续编辑秒数（15 至 7200）。脚本轮换短文和 14,000 个标题的长文，逐次核对保存结果。`FOLBY_SMOKE_BINARY=1` 让长文超过二进制传输阈值。设置 `FOLBY_SMOKE_CONTROL=1` 可用等长普通文本作对照。

`FOLBY_SMOKE_SETTLE` 指定关闭长文前后的空闲采样秒数。`FOLBY_SMOKE_LINGER` 可延长关闭后的采样。进程统计需要读取测试进程的 `/proc/<pid>/smaps_rollup` 和 `/proc/<pid>/fd`。报告脚本检查包摘要、采样和保存次数，输出不含本地路径与进程标识。

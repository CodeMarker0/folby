# Folby 更新记录

## 1.2.1 · 2026-12-27

- 关闭最后一个标签后，Folby 显示空白工作区，不再自动新建未命名文稿。可以新建文稿、打开文件或文件夹，也可以从最近记录继续写作。
- 在空白处点击加粗、斜体、删除线和高亮，各个按钮可独立开关。开始输入后才写入 Markdown 标记，按 Esc 可取消待输入格式。
- 在带格式文字的末尾关闭格式，会保留已经写好的内容。连续退格删空刚输入的文字时，一并清除对应的自动标记。表格单元格也支持这些操作。
- 中文输入法确认后再应用格式。取消拼音输入不会留下多余标记，确认的文字和格式可一次撤销。

**Folby 1.2.1** keeps the workspace open when you close the last tab. Choose a recent file or start a new document when ready. Inline styles now toggle independently and wait for text input, including in table cells. Cancelling an IME composition leaves no stray Markdown.

## 1.2.0 · 2026-12-26

拖动表格行列和图片，直接在正文里整理版面。Windows 新增原生 ARM64 版。

- 拖动行左侧或列上方的手柄调整顺序，表头固定在首行，列标题、对齐方式、公式和图片随列移动。编辑单元格时也可用 Alt + Shift + 方向键，macOS 使用 Option + Shift + 方向键。
- 表格按可见内容分配列宽，短编号给长段落留出空间。输入和中文组词时列宽保持稳定，离开单元格后重新排版。
- 图片可以在正文和表格单元格之间拖动，原图文件保留在原处。拖动时可预览落点，按 Esc 取消，放下后可一次撤销。
- Windows 安装版和便携版均提供 x64（Intel、AMD）和 ARM64（骁龙等）两种架构。自动更新沿用已安装的架构。若要在 Arm 电脑上从 x64 切换到 ARM64，请保存文稿并退出 Folby，再运行 ARM64 安装包。

**Folby 1.2.0** lets you drag table rows, columns and images in live preview. Columns adapt to the text you see and stay steady as you type. Press Esc to cancel a move or undo it in one step. Windows installers and portable ZIPs now come in x64 and ARM64. Updates keep your installed architecture.

## 1.2.0-rc.3 候选版 · 2026-12-26

Windows 现提供 x64 和 ARM64 两套原生安装包及便携版。Intel、AMD 电脑选 x64，搭载骁龙等 Arm 处理器的电脑选 ARM64。请在 Windows 设置的“系统 → 系统信息 → 系统类型”中确认。

- 保留 RC2 的自适应列宽、整行整列拖动和图片拖放。建议使用文稿副本试用。
- 客户端更新与当前安装架构匹配。Arm 电脑如需从 x64 切换到 ARM64，请先保存文稿并退出，再运行 ARM64 安装包。
- 本次为 GitHub 预发布版。微软商店和桌面自动更新仍使用正式版。

**Release candidate 3.** Windows installers and portable ZIPs are available for x64 (Intel and AMD) and ARM64 (Windows on Arm). Updates keep your installed architecture. To switch on an Arm PC, save your work, quit Folby and run the ARM64 installer.

## 1.2.0-rc.2 候选版 · 2026-12-26

本版包含 RC1 的表格行列拖动和图片拖放，并改进了表格列宽。建议先用文稿副本试用。Windows 用户可把便携版解压到独立目录，退出已打开的 Folby 后再启动。

- 实时排版中的表格按可见内容分配宽度。短编号列给长文字留出空间，链接按显示文字计算，隐藏网址不会撑宽列。
- 输入和中文组词时保持列宽稳定，离开单元格后重新排版。拖动列时，列宽和对齐方式随内容一起移动。
- 窄窗口下保留表格内部横向滚动。自动列宽只影响显示，不会改写文稿。

**Release candidate 2.** Table columns adapt to visible content and stay steady as you type. Drag rows, columns and images in live preview. On Windows, close Folby before trying the portable build in a separate folder.

## 1.2.0-rc.1 候选版 · 2026-12-26

这是首个 1.2.0 候选版，欢迎用文稿副本试用。Windows 用户可下载便携版，解压到新目录后运行 `Folby.exe`，保留现有正式版。

- 在实时排版中拖动行左侧或列上方的点状手柄，松手即可调整顺序。表头固定在首行，列标题、对齐方式、公式和图片随列移动。
- 图片可以在段落、行内文字和表格单元格之间移动。只调整 Markdown 引用，原图留在原处。单击图片仍可编辑标记。
- 拖动时显示落点，靠近边缘自动滚动。按 Esc 取消，松手后可一次撤销。动效跟随系统的减少动态效果设置。
- 编辑单元格时，按 Alt + Shift + 方向键移动当前行或列。macOS 使用 Option + Shift + 方向键。

**Release candidate.** Drag the dotted handles to reorder table rows and columns, or move pictures between text and table cells. Press Esc to cancel or undo a move in one step. Please try it on copies of your documents.

## 1.1.9 · 2026-12-25

- 支持 `<a id="concepts"></a>` 和 `<a name="concepts"></a>` 空锚点。实时排版隐藏标记，点击正文中的目录链接即可跳转。发稿检查与 HTML 导出也支持这些锚点。
- 长表格单元格在编辑时按列宽自动换行。点击公式可选中表达式，点击图片可选中图片标记，减少误改同一格中的文字。
- 修复长文档跳转后标题被表格挤出视口、编辑长链接时输入框失焦的问题。
- [Folby 官网](https://folby.byterunning.cn/) 和[在线编辑器](https://folby.byterunning.cn/play) 上线。在线版免登录，文稿和图片仅保存在当前浏览器，清理网站数据前请先导出。

## 1.1.8 · 2026-12-24

- 修复长文档翻页和大纲跳转后，标题、表格与正文偶尔显示为 Markdown 源码的问题。
- 改善长表格、代码块附近的滚动定位，减少来回翻页时的跳行。
- Mermaid 长图在正文中完整展开，随文稿一起滚动，仍可单独放大查看。
- 更新中、英、日文手册及 Windows 界面截图。

## 1.1.7 · 2026-12-22

- 点击“安装更新”后，安装成功会重新打开 Folby。开启会话恢复时回到刚才的文稿。Windows 1.1.6 直接升级也能自动重启。
- 如果无法启动安装程序，保留当前窗口和编辑内容，可在更新面板重试。

## 1.1.6 · 2026-12-22

- 记住主窗口的位置、大小和最大化状态。原显示器断开时，窗口会回到可见工作区。
- 切换源码、实时排版和主题时，保持当前阅读位置。跨屏表格按行定位。
- 查找和文件夹检索可在渲染表格内定位、突出显示和编辑命中文字。
- Ctrl + P 打开打印对话框，Ctrl + Q 快速打开文稿。Windows 仍可用 Ctrl + Alt + P 导出 PDF。macOS 使用 ⌘P 打印、⌃Q 快速打开。
- 修正调整字号后短文的标题与行号错位。Microsoft Store 版由商店管理更新。

## 1.1.5 · 2026-12-21

**升级前请将草稿另存为文件，并备份旧数据目录。** 本版统一使用 Folby 标识，新目录不会自动导入旧设置、草稿或历史。已保存的 Markdown 文件可以直接打开。Linux 的包名和命令改为 `folby`，便携版数据保存在 `FolbyData`。

- 后台检查并下载更新。自 1.1.5 起，安装版只有在点击“安装更新”后才会安装，正常退出不会触发安装。便携版提供下载链接。
- 渲染模式下，插图后按 Backspace 可一次移除图片和自动插入的留白，支持撤销，磁盘上的原图会保留。
- 大纲跳转将标题放在视口上方，标签页隐藏 Markdown 后缀，悬停仍可查看完整路径。
- 减少 Windows 磁盘缓存占用，简化更新设置。在“关于 Folby”可以打开 GitHub 项目主页。

**Before upgrading, save drafts as files and back up your data.** Folby now uses a new application identifier and data folders. Settings, drafts and history do not migrate automatically. Linux users can launch the new package with `folby`. Starting in 1.1.5, installing a downloaded update requires a click on **Install update**.

## 1.1.4 · 2026-12-20

- 界面支持十种语言，新增繁体中文、韩语、德语、西班牙语、法语、巴西葡萄牙语和俄语。打开“偏好设置 → 外观 → 界面语言”即可切换，按 F1 阅读对应语言的指南。新增语言包可离线按需加载。
- 降低多标签编辑的内存占用。久未使用的标签页释放语法树和排版缓存，保留未保存内容、光标与撤销记录。
- 长文档按改动更新字数和大纲，减少中文输入法选词时的重复计算。
- 修复切换语言后立即输入时的光标跳动，改进小窗口中的偏好设置和版本对比布局。

**Folby 1.1.4** adds Traditional Chinese, Korean, German, Spanish, French, Brazilian Portuguese and Russian. Choose a language in Settings → Appearance and press F1 for its offline guide. Inactive tabs now release rendering caches while preserving edits and undo history. Long documents also need less work during typing and IME composition.

## 1.1.4-rc.2 · 2026-12-20

- 新增繁体中文、韩语、德语、西班牙语、法语、葡萄牙语（巴西）和俄语。界面、原生菜单、Windows 安装程序和 F1 指南支持十种语言。
- 按系统语言偏好匹配地区变体。新语言包离线按需加载，各语言示例分开保存。
- 修复切换语言后立即输入时偶发的光标跳动，改进小窗口设置页、未命名标签和计数显示。

## 1.1.4-rc.1 · 2026-12-20

- 切换标签时复用最近编辑的文稿和统计结果，按改动增量更新字数与大纲。
- 释放久未使用的标签页中的语法树与排版缓存，保留未保存内容、光标、搜索和撤销记录。
- 中文输入时合并候选词的改动，减少重复拼接长文稿。

## 1.1.3 · 2026-12-20

- 表格支持插图、粘贴图片、引用式图片和 KaTeX 公式。点进单元格编辑 Markdown，移出后预览。
- 正文和表格默认自动加载视口附近的公网 HTTPS 图片。同一地址复用预览，联网恢复后自动重试。在“偏好设置 → 图片”可以关闭自动加载。
- 代码块从 1 开始显示行号，软换行不重复计数。结束围栏后留出一行，支持点击、方向键和中文输入续写。
- 精简中文、英文和日文设置提示。修复 Windows 首次安装登记中断后无法重试的问题。
- 正式版包含测试版的语言选择、Windows 原生 PDF 导出、升级保护及签名更新。Windows 尚无发布者签名，macOS 尚未签名和公证。

## 1.1.3-beta.2 · 2026-12-20

- 代码块提供可搜索的语言候选、缩写匹配和键盘选择。修复重复插入、逐个删除后留下空框，以及撤销时正文丢失的问题。
- Windows 直接导出多页 PDF，使用标题作为建议文件名，移除打印日期、窗口标题和本机地址。保留系统打印。修正正文贴近页底时末尾出现空白页的问题。
- Windows 识别旧版后沿用原目录，先准备新文件，自动卸载旧版，再安装新版。支持运行中保护与失败回滚。
- 增加六小时正式版检查、签名校验和正常退出时安装。便携版保留手动下载，自动更新可关闭。
- 新增标签触发的三平台构建、发布与 SHA-256 清单。此测试版没有 Windows 发布者签名及 Apple 开发者签名和公证。

## 1.1.2 · 2026-12-20

- 修复短行表格补填缺列时首字被下一次输入覆盖的问题。撤销行列操作、切换源码、调整对齐时保留焦点、选区和输入中的空格。
- 防止不同标签并发另存为、打开或重命名同一文稿时相互覆盖。关闭标签后返回的旧读取结果不再抢占新标签。
- 草稿写入或清理失败后可在下次同步重试。完整的恢复文件即使暂时无法重命名，也可以读取。兼容带 UTF-8 BOM 的旧版设置和草稿。
- Windows 安装和卸载前检测同一会话中运行的编辑器。普通卸载保留数据，交互式清除数据时会再次确认并默认保留。

## 1.1.1 · 2026-12-20

- 新增 Ctrl + / 切换源码模式，macOS 使用 ⌘ + /。保留原有 Ctrl + E 快捷键。
- 实时排版下，在 `| 名称 | 说明 |` 行尾按 Enter 创建表格并进入第一个数据格。
- 源码模式的标题行按一级到六级呈现不同的字号和行高，仍可直接编辑 Markdown 标记。
- 单元格支持单行引用、引用式链接和脚注。点击单元格编辑原文，按住 Ctrl 或 ⌘ 点击链接和脚注进行跳转。
- 源码采用 MIT 许可证。

## 1.1.0 候选版 · 2026-12-20

写好一篇，连图交稿。

### 写完之后

- **发稿检查**。按 Ctrl + Shift + J 检查本地图片、标题跳转、代码围栏和 Mermaid 图表。从结果回到原文，或直接重选失效图片。
- **连图打包**。确认清单后把当前文稿和可读取的本地配图保存为 ZIP。收件人解压后打开 `article.md` 即可继续编辑。原稿留在原处。网络图片、缺失文件和其他文稿保留原引用。
- **版本对比**。从历史快照中勾选要恢复的段落，保留其他修改。一次撤销可回到恢复前的状态。准备好后再保存。

### 写作体验

- 支持简体中文、英语、日语和跟随系统。切换界面语言时保留正在编辑的内容。F1 打开对应语言的写作指南。
- 大纲可折叠分支，每篇文稿分别记忆。可拖动标签排序，或通过 Ctrl + Shift + T 重新打开最近关闭的文件。
- 支持离线预览、缩放和导出十类 Mermaid 图表。可以单独授权加载网络图片，或将选中的本地图片上传到 PicGo 和兼容的 HTTPS 服务。上传前检查接收端和原图中的个人信息。
- 修正了中文输入时跨格式替换残留拼音、表格候选取消误删原选区和部分撤销后光标位置偏移。超长中文行会分段布局，保存时保留原来的逻辑行。

### 升级和兼容性

1. 先保存文稿、退出旧版并备份个人文件及数据目录。Windows 安装版继续使用 `%LOCALAPPDATA%\studio.folby.writer`。卸载旧版时保留用户数据。
2. 便携版解压到独立的可写目录，第一次启动前把备份的 `FolbyData` 复制到新版程序旁。旧图片路径仍可读取。新粘贴的配图改用 `folby-` 前缀。
3. Linux 沿用软件包名和命令 `folby`。macOS 最低目标版本调到 13.3，仅提供源码和打包配置。
4. 升级后检查最近文稿、历史和草稿。需要回退时，先将新版中尚未落盘的更改另存为 Markdown，退出新版，再用独立的旧版数据备份启动旧程序。

### 已知限制

- 恢复较多长文时，新版先显示当前稿。第一次切到其他标签需读取文件，实测重复切换也比 1.0 慢。Linux 高频切换密集标题文稿时出现持续的内存增长。
- Windows 安装包未签名。macOS 尚未实机验收。各平台测试范围及性能数据详见[测试报告](docs/TESTING.md)。

## 1.0.0

提供实时 Markdown 编辑、源码模式、章节移动、中文排版建议、本地历史与草稿恢复、独立 HTML 和系统打印。

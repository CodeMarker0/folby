# Folby 发布流程

## 触发构建

先在仓库根目录的 `CHANGELOG.md`（英文）、`CHANGELOG.zh-CN.md` 和 `CHANGELOG.ja.md` 增加相同版本号与日期的记录。每版使用二级标题，版本号放在首位。GitHub Release 从英文版提取本版内容。官网按语言展示完整记录，构建时检查三种语言的版本顺序和日期。

推送到本仓库的版本标签触发 [Release Folby](../.github/workflows/release.yml)。标签必须指向 master 的提交，格式为 `v1.2.3` 或 `1.2.3`。测试标签支持 `-alpha.1`、`-beta.1` 或 `-rc.1`。各数字部分以十进制书写，不加多余的前导零。发布前先在 Actions 选择 master 手动运行一次，只生成工作流产物，不创建 Release。

1. 检查版本、更新记录、安装和升级回归、隐私说明及三语手册。确认 Git 工作树干净并已推送到 master。
2. 手动触发演练，检查三个平台的测试与打包结果，以及 distribution 中的签名、版本和校验清单。
3. 只有确定对外发布时，才创建并推送对应标签。请逐个推送标签。工作流从标签构建，在所有包就绪后创建草稿、上传文件并发布。测试标签仅创建预发布，自动检查只跟踪正式版。
4. 如上传或发布失败，先检查该标签的草稿和日志。不要移动已公开的标签，也不要以不同文件覆盖已发布的版本。

工作流从标签派生版本号。在一次性检出目录内用 `python scripts/tag_release.py prepare v1.2.3` 同步 npm、Cargo、Tauri、第三方声明与手册。源码 ZIP 保留打标签时的 Git 树。若标签与源码内的版本不同，复现构建前先执行相同的 prepare 命令。

## 分发文件

Windows x64 提供 NSIS 安装包和便携 ZIP。Linux amd64 提供 deb，预发布版本在 dpkg 元数据中使用波浪号，便于之后升到同号正式版。macOS 通用构建包含 Intel 和 Apple 芯片的程序、DMG 及更新用 app.tar.gz。另含源码、三语离线手册和 SHA256SUMS.txt。下载前请注意操作系统签名状态，参阅 [Code signing policy](../README.md#code-signing-policy)。

## 更新签名

客户端只接受指定仓库发布的稳定版，验证平台、版本、来源和更新签名。下载就绪后由用户点击“安装更新”并完成文稿保存。取消保存或普通退出都不会触发安装。便携版仅提供下载链接。参阅 [Windows 安装器](../src-tauri/nsis/README.md)。

仓库的 Actions Secret `TAURI_SIGNING_PRIVATE_KEY` 只用于合并后的签名步骤。公钥随客户端发布，位于 `src-tauri/tauri.conf.json`。每个更新包均用锁定版本的 Tauri CLI 签名并绑定版本，工作流使用 Minisign 复核后生成 `latest.json`。不要把私钥、密码、临时签名材料或个人凭据加入仓库。请维护者单独安全备份密钥，轮换前须先制定兼容旧版客户端的迁移方案。该签名不能代替 Windows Authenticode 或 macOS Developer ID。

## 验证

- 单元测试使用 `python scripts/test_tag_release.py`、`python scripts/test_release.py`、`npm test` 和 `cargo test --release --locked --lib --manifest-path src-tauri/Cargo.toml`。
- Windows 升级使用独立的应用标识。执行 [测试指南](TESTING.md) 中的构建步骤后，以相应 bin 目录运行 `node scripts/windows-pdf.mjs <bin>`。需在测试环境安装 Python 的 pypdf。脚本验证建议文件名、取消、原稿完整性和多页 PDF 中的页眉页脚。
- Linux 使用 [Linux 说明](LINUX.md) 中的独立 dpkg 根目录、桌面与输入法测试。

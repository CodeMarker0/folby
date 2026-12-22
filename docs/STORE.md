# Microsoft Store 构建

在 Windows x64 安装 Rust、Node.js、Windows SDK 和 WebView2，在项目根目录执行 `npm ci`。仅为正式版本生成 MSIX，版本的第四段为商店保留的 0。

在 Partner Center 的 MSIX 应用下打开“产品管理 → 产品标识”，将下列三个值写入本机的 `.dev/store/identity.json`。请使用自己保留的产品及其名称。脚本中的显示名和图标用于 Folby。

```json
{
  "Name": "Package/Identity/Name",
  "Publisher": "Package/Identity/Publisher",
  "PublisherDisplayName": "Package/Properties/PublisherDisplayName"
}
```

将 SDK 路径替换为包含 MakeAppx 和 MakePri 的 x64 目录。在项目根目录运行以下命令。

```powershell
$sdk = "C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64"
python scripts/test_store.py
python scripts/store.py --identity .dev/store/identity.json --sdk "$sdk"
```

构建输出位于 `release/Folby-<版本>-Store`。生成器会解包并核对程序、资源和许可文件。可使用 MakeAppx 解包到新的测试目录，再执行 `node scripts/windows-store.mjs <解包目录>` 验证版本、编辑和更新隔离。该测试使用临时数据目录。另需在测试设备验证商店安装、文件关联、升级和卸载。

此包适用于 Windows 10 版本 2004 或更新的桌面系统，需要 WebView2。应用以普通用户运行，通过 `runFullTrust` 启动 Win32 进程。MSIX 交由 Partner Center 审核和签名，请勿将未签名的 MSIX 当作普通安装程序分发。GitHub 标签仍发布独立安装版、便携版及其他桌面包。商店提交和审核单独进行。

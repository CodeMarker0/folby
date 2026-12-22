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

此包适用于 Windows 10 版本 2004 或更新的桌面系统，需要 WebView2。应用以普通用户运行，通过 `runFullTrust` 启动 Win32 进程。MSIX 交由 Partner Center 审核和签名，请勿将未签名的 MSIX 当作普通安装程序分发。

## 按正式标签提交更新

[Microsoft Store 工作流](../.github/workflows/store.yml) 在 Release Folby 成功发布正式版后运行。它核对标签、提交和公开 Release，从同一提交构建 MSIX，检查包内容、启动桌面测试并上传 Actions 构建产物。测试标签、草稿和手动预构建不会触发自动送审。

首次上架须先在 Partner Center 完成。首次发布之前或没有关联 Entra 租户时，保留打包功能即可。未设置发布身份时，自动任务会明确报告只生成了 MSIX。在合作伙伴中心更新程序包时，可以沿用已有的商店文案、截图和定价。

### 一次性配置

1. 设置仓库 Actions 变量 `FOLBY_STORE_IDENTITY`，内容为上方三个字段和 `StoreId` 组成的 JSON。Folby 的商店 ID 为 `9N393DS4G9XK`。这些是公开包标识，不包括登录凭据。
2. 按[微软提交 API 的先决条件](https://learn.microsoft.com/en-us/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services)关联 Microsoft Entra 租户，在 Partner Center 的用户管理中为专用 Entra 应用分配 Manager 角色。这个角色有发布权限，请勿与其他服务共用。
3. 在仓库创建 `microsoft-store` 环境，部署分支仅允许 `master`。在 Entra 应用上配置 GitHub Actions 联合身份。颁发者为 `https://token.actions.githubusercontent.com`，受众为 `api://AzureADTokenExchange`。从下列命令获取仓库实际的主体前缀，后接 `:environment:microsoft-store`。保留返回的名称大小写和不可变 ID。详见 [GitHub OIDC 主体格式](https://docs.github.com/en/actions/reference/security/oidc)。

   ```sh
   gh api repos/CodeMarker0/folby/actions/oidc/customization/sub --jq .sub_claim_prefix
   ```

4. 将租户 ID 和应用客户端 ID 分别设置为仓库 Actions 变量 `FOLBY_STORE_TENANT_ID` 和 `FOLBY_STORE_CLIENT_ID`。工作流使用短期凭据，无需在 GitHub 存放微软密码或客户端密钥。
5. 使用最新正式标签从 `master` 手动运行 `Microsoft Store`，先选 `verify` 确认身份和线上包匹配。设置两个 ID 之后，后续正式版会自动尝试送审。移除客户端 ID 可停用自动送审。

### 验证与重试

- `package` 仅生成并测试指定正式版的商店包，适合首次上架或离线验证。
- `verify` 额外读取商店信息，检查身份和版本，不创建新提交。
- `submit` 只为最新正式版提交更新。已发布相同版本时跳过。如已有草稿、正在审核、包类型发生变化或试图降级，任务停止且不会删除提交。仅替换唯一的 x64 MSIX，沿用原有商店信息和立即发布设置。

提交被微软接收后仍需认证。请在 [Partner Center](https://partner.microsoft.com/zh-cn/dashboard/products/9N393DS4G9XK/overview) 查看结果。网络中断或提交失败时，先检查现有提交。微软建议由 API 创建的草稿继续使用 API 处理。在确认状态前不要手动编辑或删除草稿。仅在没有待处理提交的情况下重跑最新版本的 `submit`。

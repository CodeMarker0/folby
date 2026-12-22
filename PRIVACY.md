# Folby 隐私政策 · Privacy policy

适用于 Folby 1.1.6 和后续沿用本政策的版本。2026-12-22 更新。

## 本地文件

Folby 不要求账号，没有内置广告、行为分析或自动崩溃上传。正文、工作区路径、最近打开的记录、阅读位置、偏好、恢复草稿和版本历史保存在本机。它们没有额外应用层加密。历史可能包含已经从正文删除的内容。请使用可信的系统账户和磁盘保护。

可在“偏好设置 → 存储”清除历史和最近记录。卸载通常会保留本地资料。在 Windows 勾选清除数据并确认之前，请备份示例笔记本、尚未保存的文稿和历史。便携版的数据保存在应用旁边的 `FolbyData`。如文稿位于云同步目录，相关服务会按自身设置处理文件。

## 网络请求

**Microsoft Store 版。** 此版本使用独立的本地数据目录，由 Microsoft Store 管理安装和更新。Folby 不会向 GitHub 查询或下载更新。卸载商店应用或重置其数据前，请把个人文稿另存到应用目录以外。Microsoft Store 的分发服务适用 [Microsoft 隐私声明](https://privacy.microsoft.com/privacystatement)。

**GitHub 发行版。** 安装版和便携版默认定期向 GitHub Releases 检查正式版本。最近一次成功检查的时间戳保存在本机。可在“偏好设置 → 存储 → 自动更新”关闭，或在“关于”手动检查。安装版可在本机暂存一份通过签名校验的更新包。只有点击“安装更新”才会安装。GitHub 及其分发服务会收到 IP 地址、请求时间、用户代理和请求的资源路径。更新请求不发送文稿、路径、图床令牌或设备标识。参阅 [GitHub 隐私声明](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement)。

**图片预览**　实时排版时，正文和表格中的公网 HTTPS 图片接近可见区域就会自动加载。图片服务器可以看到你的 IP 地址、请求时间和图片路径（含查询参数）。带唯一标识的链接可能被用来跟踪阅读行为。请求不带浏览器 Cookie、文稿路径或图床令牌，不跟随重定向。连接失败时最多自动重试一次，恢复联网后会重新加载失败的可见图片。切换文稿时清空临时预览。打开来源不明的文件前，可在“偏好设置 → 图片”关闭“自动加载网络图片”。

**上传与导出**　上传操作将选择的图片发往用户配置的本机 PicGo 服务或 HTTPS 服务，可能包含原图内嵌的拍摄信息。用于上传的 Bearer 令牌不会写入偏好设置。渲染 Mermaid 和生成独立 HTML 无需外部渲染服务。导出文件可能包含正文中的链接、注释、元数据或本地配图，分享前请复核。

**平台服务。** 打开外部链接、使用操作系统拼写服务、系统打印、安装 WebView2、使用系统 WebView 或同步目录，可能触发相应平台或第三方网络请求。请查阅各服务提供者的隐私政策。

## 反馈

常规问题可在 [GitHub Issues](https://github.com/CodeMarker0/folby/issues) 反馈。GitHub Issues 公开可见，提交前请删去文稿、密钥、令牌、账号、私人路径及截图中的敏感内容。

## English summary

Folby stores documents, settings, recent paths, drafts and history locally without extra app-level encryption. There is no Folby account, analytics, advertising or automatic crash upload.

The Microsoft Store edition has its own local profile. Microsoft Store manages installation and updates under the [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement). Folby does not contact GitHub for updates in this edition. Back up documents outside the app folder before you reset or uninstall it.

For builds distributed on GitHub, GitHub receives ordinary network request metadata for stable release checks and downloads. Automatic checks are enabled by default and can be disabled in **Settings → Storage → Automatic updates**. Checks do not send manuscript text, local paths, credentials or device identifiers.

Public HTTPS images load automatically near the viewport. Hosts receive your IP, request time and the image path including query parameters. Unique URLs can track when a document is viewed. Requests omit browser cookies and upload tokens and do not follow redirects. A failed connection can be retried once. Failed previews can reload when connectivity returns. Disable **Settings → Image → Load remote images automatically** before opening untrusted documents.

Uploads require confirmation. The destination you choose receives the original image, including any embedded metadata. Your OS, WebView, cloud storage and external services have their own policies. Clear history and recent entries in Settings. Back up your work before deleting the local profile.

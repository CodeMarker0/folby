# Folby privacy policy

**English** · [简体中文](PRIVACY.zh-CN.md) · [日本語](PRIVACY.ja.md)

Updated December 22, 2026. Applies to Folby 1.1.6 and later versions that use this policy.

## Local files

Folby requires no account and includes no advertising, behavioral analytics or automatic crash uploads. It stores document text, workspace paths, recent files, reading positions, preferences, recovery drafts and version history on your device without additional application-level encryption. History may contain text you have since deleted. Protect access to your operating system account and disk.

Clear history and recent files under **Settings → Storage**. Uninstalling normally keeps local data. Before selecting and confirming data deletion on Windows, back up the sample notebook, unsaved documents and history. Portable builds store data in `FolbyData` beside the app. Cloud services may process documents saved to synced folders according to their own settings.

## Network requests

**Microsoft Store edition.** This edition has a separate local data folder. Microsoft Store manages installation and updates. Folby does not check GitHub for updates or download them from GitHub. Before resetting or uninstalling the Store edition, save personal documents outside the app folder. Microsoft Store distribution is covered by the [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement).

**GitHub editions.** Installed and portable copies periodically check GitHub Releases for stable versions by default. The last successful check time is stored locally. Disable checks under **Settings → Storage → Automatic updates** or check manually in **About Folby**. Installed copies may stage a signature-verified update locally and install it only when you select **Install update**. GitHub and its distribution services receive your IP address, request time, user agent and requested resource path. Update requests do not send documents, local paths, image-host credentials or device identifiers. See the [GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).

**Image previews.** Public HTTPS images in text and tables load automatically near the visible area in live preview. Image hosts receive your IP address, request time and image path, including query parameters. Unique URLs can track viewing activity. Requests omit browser cookies, document paths and upload tokens, and do not follow redirects. Folby can retry a failed connection once and reload failed visible previews when connectivity returns. Switching documents clears temporary previews. Before opening untrusted files, disable **Settings → Image → Load remote images automatically**.

**Upload and export.** Uploads send selected images to the local PicGo service or HTTPS destination you configured. Images may include embedded camera data. Folby does not write bearer tokens to preferences. Mermaid rendering and standalone HTML export require no external rendering service. Review exported files for links, comments, metadata and local images before sharing.

**Platform services.** Opening external links, system spell checking, printing, installing WebView2, using the system WebView or syncing folders may trigger requests to other services. See the policies of the respective providers.

## Feedback

Report issues on [GitHub Issues](https://github.com/CodeMarker0/folby/issues). Reports are public. Remove private text, keys, tokens, account details, personal paths and sensitive content in screenshots before submitting.

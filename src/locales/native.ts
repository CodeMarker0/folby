export const nativeMessages = {
  尚未确认原文件状态: ['Original file status unknown', '元のファイルを確認できません'],
  '无法及时确认「{name}」的磁盘副本。关闭前可以先将当前内容另存为新文稿。': [
    'The disk check for “{name}” timed out. You can save a copy before closing.',
    '「{name}」のディスク上の内容を時間内に確認できませんでした。閉じる前に別名で保存できます。',
  ],
  压缩包内的图片文件名无效: [
    'Invalid image filename in the archive.',
    'ZIP 内の画像ファイル名が無効です。',
  ],
  无法写入导出文件: ['Could not write the exported file.', '書き出し先にファイルを保存できません。'],
  '已有文稿正在打包，请稍后重试': [
    'A document is already being packaged. Try again shortly.',
    '別の文書をパッケージ化しています。しばらくしてから再試行してください。',
  ],
  导出任务标识无效: ['Invalid export ID.', '書き出し ID が無効です。'],
  '一次最多打包 512 张图片': [
    'An archive can contain up to 512 images.',
    '一度にまとめられる画像は 512 枚までです。',
  ],
  请先保存文稿再打包本地图片: [
    'Save the document before packaging its local images.',
    'ローカル画像をまとめる前に文書を保存してください。',
  ],
  压缩包内有重复的图片文件名: [
    'Duplicate image filename in the archive.',
    'ZIP 内に同じ名前の画像があります。',
  ],
  '请选择 .zip 文件': ['Choose a .zip file.', '.zip ファイルを選択してください。'],
  '图片格式已发生变化，请重新检查后打包': [
    'An image format changed. Check the images and export again.',
    '画像の形式が変わりました。画像を確認して書き出し直してください。',
  ],
  '打包的图片总量不能超过 256 MiB': [
    'The combined image size cannot exceed 256 MiB.',
    '画像の合計サイズは 256 MiB までです。',
  ],
  导出目标不是可写的普通文件: [
    'Choose a writable regular file for export.',
    '書き込み可能な通常のファイルを選択してください。',
  ],
  '导出期间目标文件发生变化，请重新选择': [
    'The destination changed during export. Choose the file again.',
    '書き出し中に保存先が変更されました。ファイルを選び直してください。',
  ],
  '图片尺寸过大，请缩小至 6400 万像素以内且单边不超过 32768 像素': [
    'Resize the image to at most 64 megapixels and 32,768 pixels per side.',
    '画像を 6,400 万画素以内、各辺を 32,768 ピクセル以内に縮小してください。',
  ],
  '动画帧数或总像素过多，请缩小图片或缩短动画': [
    'Too many frames or pixels. Reduce the image size or shorten the animation.',
    'フレーム数または総画素数が多すぎます。画像を縮小するか、アニメーションを短くしてください。',
  ],
  '，原文备份位于 ': ['. Original backup saved at ', '。元の文書のバックアップは次の場所にあります。 '],
  '编码后的文档超过 32 MiB 上限': [
    'The encoded document exceeds 32 MiB.',
    '変換後の文書が 32 MiB を超えています。',
  ],
  不接受压缩编码的图片服务响应: [
    'The image service must return an uncompressed response.',
    '画像サービスが圧縮したレスポンスには対応していません。',
  ],
  不能在隐藏文件夹中搜索: ['Search skips hidden folders.', '非表示のフォルダは検索できません。'],
  '不支持此图片格式，请使用 PNG、JPEG、GIF、WebP、AVIF 或 BMP': [
    'Use a PNG, JPEG, GIF, WebP, AVIF or BMP image.',
    'PNG、JPEG、GIF、WebP、AVIF、BMP のいずれかを使用してください。',
  ],
  草稿标识无效: ['Invalid draft ID.', '下書きの ID が無効です。'],
  '草稿超过 32 MiB 上限': ['The draft exceeds 32 MiB.', '下書きが 32 MiB を超えています。'],
  '草稿存储异常，请重新启动栖页': [
    'Draft storage is unavailable. Restart Folby.',
    '下書きを保存できません。Folby を再起動してください。',
  ],
  '草稿内容异常，已保留原件 ': [
    'The draft is damaged. The original was kept at ',
    '下書きの内容に問題があります。元のファイルは以下に残っています。 ',
  ],
  '磁盘空间不足，请释放空间后重试或另存到其他磁盘': [
    'Free some disk space or save to another drive.',
    'ディスクの空き容量を確保するか、別のドライブに保存してください。',
  ],
  '此操作只支持本地可用的文件，请先下载到本机': [
    'Download the file to this device first.',
    '先にファイルをこのデバイスにダウンロードしてください。',
  ],
  '此文档为只读文件，请另存为新文档': [
    'This document is read-only. Save a copy instead.',
    '読み取り専用の文書です。別名で保存してください。',
  ],
  '存储服务繁忙，请重新启动栖页': [
    'Storage is busy. Restart Folby.',
    'ストレージを使用できません。Folby を再起動してください。',
  ],
  '存储任务中断，': ['Storage operation interrupted. ', '保存処理が中断されました。 '],
  '待插入图片过多，请稍后重试': [
    'Too many images are waiting. Try again shortly.',
    '挿入待ちの画像が多すぎます。しばらくしてから再試行してください。',
  ],
  '读取时文档已被其他程序修改，请重新打开': [
    'Another app changed the document while it was opening. Open it again.',
    '読み込み中に別のアプリが文書を変更しました。開き直してください。',
  ],
  '返回路径格式无效，例如 data.url 或 result[0]': [
    'Use a response field such as data.url or result[0].',
    'レスポンスの項目は data.url や result[0] の形式で指定してください。',
  ],
  '访问被拒绝，请检查文件权限或只读属性': [
    'Access denied. Check file permissions and read-only settings.',
    'アクセスが拒否されました。アクセス権と読み取り専用の設定を確認してください。',
  ],
  '服务返回了重定向，请直接填写最终地址': [
    'The server redirected the request. Enter the destination URL directly.',
    'リダイレクト先の URL を直接入力してください。',
  ],
  '服务请求过于频繁，请稍后重试': [
    'Too many requests. Try again later.',
    'リクエストが多すぎます。しばらくしてから再試行してください。',
  ],
  '仅支持不含凭据的公网 HTTPS 地址': [
    'Use a public HTTPS URL without embedded credentials.',
    '認証情報を含まない公開 HTTPS URL を使用してください。',
  ],
  链接无效: ['Invalid link.', 'リンクが無効です。'],
  令牌格式无效: ['Invalid token format.', 'トークンの形式が無効です。'],
  '路径不能包含设备名、非法字符或过长的文件名': [
    'The path contains a device name, an invalid character or a filename that is too long.',
    'パスにデバイス名、無効な文字、または長すぎるファイル名が含まれています。',
  ],
  路径或文件名无效: ['Invalid path or filename.', 'パスまたはファイル名が無効です。'],
  目录不可用: ['The directory is unavailable.', 'ディレクトリを使用できません。'],
  栖页启动失败: ['Folby could not start.', 'Folby を起動できませんでした。'],
  '请将搜索内容缩短至 256 个字符以内': [
    'Use 256 characters or fewer for your search.',
    '検索語を 256 文字以内にしてください。',
  ],
  请使用本地可用的普通图片文件: [
    'Choose a regular image file available on this device.',
    'このデバイスに保存された通常の画像ファイルを選択してください。',
  ],
  '请使用有效的文件名，并保留 Markdown 或 TXT 扩展名': [
    'Use a valid filename with a Markdown or TXT extension.',
    '有効なファイル名と Markdown または TXT の拡張子を指定してください。',
  ],
  '请选择 .html 或 .htm 文件': [
    'Choose an .html or .htm file.',
    '.html または .htm ファイルを選択してください。',
  ],
  '请选择 Markdown 或 TXT 文档': [
    'Choose a Markdown or TXT document.',
    'Markdown または TXT 文書を選択してください。',
  ],
  请选择本地图片文件: ['Choose a local image file.', 'ローカルの画像ファイルを選択してください。'],
  请引用本地图片文件: ['Use a local image path.', 'ローカル画像のパスを指定してください。'],
  '请只填写令牌本身，不包含 Bearer 前缀或空格': [
    'Enter the token without the Bearer prefix or spaces.',
    'Bearer の接頭辞とスペースを除いたトークンだけを入力してください。',
  ],
  '设置必须为 JSON 对象': ['Settings must be a JSON object.', '設定には JSON オブジェクトが必要です。'],
  '设置存储异常，请重新启动栖页': [
    'Settings storage is unavailable. Restart Folby.',
    '設定を保存できません。Folby を再起動してください。',
  ],
  '设置内容超过 1 MiB 上限': ['Settings exceed 1 MiB.', '設定が 1 MiB を超えています。'],
  '同名文件已存在，请选择另一个名称': [
    'A file with this name already exists. Choose another name.',
    '同じ名前のファイルがあります。別の名前を指定してください。',
  ],
  '图床返回的链接不是安全的公网 HTTPS 地址': [
    'The service did not return a valid public HTTPS image URL.',
    '画像サービスが有効な公開 HTTPS URL を返しませんでした。',
  ],
  '图床链接中含有认证信息，已拒绝插入': [
    'The returned URL contains credentials and cannot be inserted.',
    '認証情報を含むため、返された URL は挿入できません。',
  ],
  '图床没有返回有效的 JSON 数据': [
    'The image service did not return valid JSON.',
    '画像サービスのレスポンスが有効な JSON ではありません。',
  ],
  '图床未接受图片，请检查上传配置': [
    'The image service rejected the file. Check your upload settings.',
    '画像が拒否されました。アップロード設定を確認してください。',
  ],
  图床响应过大: ['The upload response is too large.', 'アップロードのレスポンスが大きすぎます。'],
  '图片超过 16 MiB 上限': ['The image exceeds 16 MiB.', '画像が 16 MiB を超えています。'],
  图片超过服务允许的大小: [
    "The image exceeds the service's size limit.",
    '画像がサービスのサイズ上限を超えています。',
  ],
  '图片传输超时，请检查服务地址或网络': [
    'Image transfer timed out. Check the service address and your connection.',
    '画像の転送がタイムアウトしました。サービスのアドレスとネットワークを確認してください。',
  ],
  '图片传输任务较多，请稍后重试': [
    'Image transfers are busy. Try again shortly.',
    '画像を転送中です。しばらくしてから再試行してください。',
  ],
  图片读取服务不可用: ['Image loading is unavailable.', '画像を読み込めません。'],
  图片队列不可用: ['The image queue is unavailable.', '画像の待ち行列を使用できません。'],
  '图片服务拒绝访问，请检查令牌和权限': [
    'Access denied. Check the image service token and permissions.',
    '画像サービスへのアクセスが拒否されました。トークンとアクセス権を確認してください。',
  ],
  '图片服务连接失败，请检查服务地址、证书和网络': [
    'Could not connect. Check the image service URL, certificate and network.',
    '画像サービスに接続できません。URL、証明書、ネットワークを確認してください。',
  ],
  '图片服务请求失败，请检查配置或稍后重试': [
    'The image request failed. Check your settings or try again later.',
    '画像のリクエストに失敗しました。設定を確認するか、後で再試行してください。',
  ],
  图片格式不受支持或文件不完整: [
    'The image is incomplete or uses an unsupported format.',
    '画像が不完全か、対応していない形式です。',
  ],
  '图片路径不是有效的 UTF-8 字符串': [
    'The image path is not valid UTF-8.',
    '画像のパスが有効な UTF-8 ではありません。',
  ],
  图片目录中已存在同名文件: [
    'A file with this name already exists in the image folder.',
    '画像フォルダに同名のファイルがあります。',
  ],
  图片数据不完整: ['Incomplete image data.', '画像データが不完全です。'],
  图片数据无效: ['Invalid image data.', '画像データが無効です。'],
  图片响应类型与文件内容不一致: [
    'The image type does not match the file contents.',
    '画像の種類とファイルの内容が一致しません。',
  ],
  图片已失效: ['The image selection has expired.', '画像の選択が期限切れです。'],
  '图片已失效，请重新拖入': [
    'The image selection expired. Drop the image again.',
    '画像の選択が期限切れです。もう一度ドラッグしてください。',
  ],
  '图片字段名只支持字母、数字、下划线、点、短横线和方括号': [
    'Use letters, digits, underscores, periods, hyphens or square brackets in the image field name.',
    '画像のフィールド名には英数字、下線、ピリオド、ハイフン、角括弧を使用してください。',
  ],
  '未能备份原文，请另存为新文档。': [
    'Could not back up the original. Save a copy instead. ',
    '元の文書をバックアップできませんでした。別名で保存してください。 ',
  ],
  '未能写入恢复草稿，': [
    'Could not write the recovery draft. ',
    '復元用の下書きを保存できませんでした。 ',
  ],
  '未找到图片链接，请检查图床的返回路径': [
    'No image URL found. Check the response field path.',
    '画像の URL が見つかりません。レスポンスの項目を確認してください。',
  ],
  '文档超过 32 MiB 上限': ['The document exceeds 32 MiB.', '文書が 32 MiB を超えています。'],
  '文档中含有空字符，请检查是否为二进制文件或 UTF-16 编码': [
    'The document contains NUL characters. Check whether it is a binary or UTF-16 file.',
    '文書に NUL 文字が含まれています。バイナリまたは UTF-16 ファイルかどうかを確認してください。',
  ],
  '文件不是有效的 UTF-8 文本，请转换编码后再打开': [
    'Convert the file to UTF-8 and open it again.',
    'ファイルを UTF-8 に変換してから開き直してください。',
  ],
  '文件操作失败，': ['File operation failed. ', 'ファイル操作に失敗しました。 '],
  '文件操作中断，': ['File operation interrupted. ', 'ファイル操作が中断されました。 '],
  文件夹不可用: ['The folder is unavailable.', 'フォルダを使用できません。'],
  '文件名或路径过长，请换用更短的名称': [
    'The path or filename is too long. Use a shorter name.',
    'パスまたはファイル名が長すぎます。短い名前に変更してください。',
  ],
  '文件名无法表示为 UTF-8': [
    'The filename cannot be represented in UTF-8.',
    'ファイル名を UTF-8 で表現できません。',
  ],
  文件名无效: ['Invalid filename.', 'ファイル名が無効です。'],
  '文件权限服务不可用，请重新启动栖页': [
    'File permissions are unavailable. Restart Folby.',
    'ファイルのアクセス権を確認できません。Folby を再起動してください。',
  ],
  文件写入队列不可用: ['The file write queue is unavailable.', 'ファイルの書き込みを開始できません。'],
  文件写入任务异常: ['The file write failed.', 'ファイルへの書き込みに失敗しました。'],
  '文件正被其他程序锁定，请稍后重试或另存为新文稿': [
    'Another app has locked the file. Try again later or save a copy.',
    '別のアプリがファイルをロックしています。後で再試行するか、別名で保存してください。',
  ],
  '文件正被其他程序占用，请稍后重试或另存为新文稿': [
    'Another app is using the file. Try again later or save a copy.',
    '別のアプリがファイルを使用中です。後で再試行するか、別名で保存してください。',
  ],
  无法保存含有空字符的文档: [
    'Cannot save a document containing NUL characters.',
    'NUL 文字を含む文書は保存できません。',
  ],
  无法初始化安全网络连接: [
    'Could not initialize a secure connection.',
    '安全な接続を初期化できませんでした。',
  ],
  无法处理这个搜索词: ['Could not process this search term.', 'この検索語を処理できませんでした。'],
  无法读取文件列表: ['Could not read the file list.', 'ファイル一覧を読み込めませんでした。'],
  无法更新应用菜单: [
    'Could not update the application menu.',
    'アプリのメニューを更新できませんでした。',
  ],
  '无法解析草稿文件，已保留原件 ': [
    'Could not read the draft. The original was kept at ',
    '下書きを読み込めませんでした。元のファイルは以下に残っています。 ',
  ],
  '无法解析图片服务地址，请检查网络与域名': [
    'Could not resolve the image service address. Check your connection and domain name.',
    '画像サービスのアドレスを解決できません。ネットワークとドメイン名を確認してください。',
  ],
  无法准备要上传的图片: [
    'Could not prepare the image for upload.',
    '画像をアップロードする準備ができませんでした。',
  ],
  '无权访问此路径，请通过打开对话框重新选择': [
    'Access denied. Select the path again in the Open dialog.',
    'アクセスが許可されていません。「開く」ダイアログでもう一度選択してください。',
  ],
  '需要 Base64 格式的图片数据': [
    'Base64 image data is required.',
    'Base64 形式の画像データが必要です。',
  ],
  要重命名的文档不存在: [
    'The document to rename no longer exists.',
    '名前を変更する文書が見つかりません。',
  ],
  '一次最多打开 64 项，其余项目请分批打开': [
    'Open up to 64 items at a time. Open the rest in smaller groups.',
    '一度に開けるのは 64 件までです。残りは分けて開いてください。',
  ],
  '已阻止访问本机、内网或保留网络地址': [
    'Local, private and reserved addresses are blocked.',
    'ローカル、プライベート、予約済みのアドレスへのアクセスは制限されています。',
  ],
  找不到上级文件夹: ['Parent folder not found.', '親フォルダが見つかりません。'],
  '找不到图片或服务接口，请核对地址': [
    'Image or service endpoint not found. Check the address.',
    '画像またはサービスのエンドポイントが見つかりません。アドレスを確認してください。',
  ],
  '找不到文件或文件夹，请检查路径': [
    'File or folder not found. Check the path.',
    'ファイルまたはフォルダが見つかりません。パスを確認してください。',
  ],
  找不到这个历史版本: ['This version could not be found.', 'このバージョンが見つかりません。'],
  只能打开普通文稿文件: ['Choose a regular document file.', '通常の文書ファイルを選択してください。'],
  只能打开普通文件: ['Only regular files can be opened.', '通常のファイルだけを開けます。'],
  '只支持打开 HTTP 或 HTTPS 网页': [
    'Only HTTP and HTTPS web pages can be opened.',
    'HTTP または HTTPS のウェブページだけを開けます。',
  ],
  最近记录存储异常: ['Recent items are unavailable.', '最近使った項目を読み込めません。'],
  'PicGo 地址须为 http://127.0.0.1:端口/upload': [
    'Use a PicGo address such as http://127.0.0.1:36677/upload.',
    'PicGo のアドレスは http://127.0.0.1:36677/upload の形式で指定してください。',
  ],
  '文件超过 1 MiB 上限': ['The file exceeds 1 MiB.', 'ファイルが 1 MiB を超えています。'],
  '文件超过 8 MiB 上限': ['The file exceeds 8 MiB.', 'ファイルが 8 MiB を超えています。'],
  '文件超过 16 MiB 上限': ['The file exceeds 16 MiB.', 'ファイルが 16 MiB を超えています。'],
  '文件超过 32 MiB 上限': ['The file exceeds 32 MiB.', 'ファイルが 32 MiB を超えています。'],
  '文件超过 193 MiB 上限': ['The file exceeds 193 MiB.', 'ファイルが 193 MiB を超えています。'],
} as const

const nativePrefixes = [
  '文件操作失败，',
  '文件操作中断，',
  '存储任务中断，',
  '未能写入恢复草稿，',
  '未能备份原文，请另存为新文档。',
  '无法解析草稿文件，已保留原件 ',
  '草稿内容异常，已保留原件 ',
] as const

// This module is eagerly loaded by i18n. Accept its translator at the call
// site instead of importing the catalogue back during module initialization.
function nativeText(key: string) {
  const locale = typeof document === 'undefined' ? 'zh-CN' : document.documentElement.lang
  if (locale !== 'en' && locale !== 'ja') return key
  return nativeMessages[key as keyof typeof nativeMessages]?.[locale === 'en' ? 0 : 1] ?? key
}

export function translateNativeError(
  err: string,
  translate: (key: string) => string = nativeText,
): string {
  // CONFLICT is a control-flow marker. It must reach the save dialog intact.
  if (!err || err === 'CONFLICT') return err
  let message = err
  let prefix = ''
  for (let depth = 0; depth < 4; depth++) {
    const key = nativePrefixes.find((candidate) => message.startsWith(candidate))
    if (!key) break
    prefix += translate(key)
    message = message.slice(key.length)
    if (key.endsWith(' ')) return prefix + message
  }
  const backup = '，原文备份位于 '
  const index = message.indexOf(backup)
  if (index >= 0)
    return prefix + message.slice(0, index) + translate(backup) + message.slice(index + backup.length)
  return prefix + (Object.hasOwn(nativeMessages, message) ? translate(message) : message)
}

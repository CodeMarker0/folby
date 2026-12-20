export const publishMessages = {
  '导出 PDF': ['Export PDF', 'PDF を書き出す'],
  系统打印: ['System print dialog', 'システム印刷'],
  已完成: ['Completed', '完了'],
  待完成: ['To do', '未完了'],
  无标题: ['Untitled heading', '見出しなし'],
  目录: ['Contents', '目次'],
  文章目录: ['Table of contents', '文書の目次'],
  图片: ['Image', '画像'],
  '{name}（未嵌入）': ['{name} (not embedded)', '{name}（埋め込みなし）'],
  未命名文档: ['Untitled document', '名称未設定の文書'],
  '内嵌图片数据超过 128 MiB，请压缩图片后再试': [
    'Embedded images exceed 128 MiB. Compress the images and try again.',
    '埋め込み画像が 128 MiB を超えています。画像を圧縮してからもう一度お試しください。',
  ],
  '有 {count} 张本地图片无法嵌入，请检查文件与访问权限': [
    'Missing local images ({count}). Check the files and permissions.',
    'ローカル画像を {count} 件埋め込めませんでした。ファイルとアクセス権を確認してください。',
  ],
  '有 {count} 张内嵌图片无效或过大，已保留替代文字': [
    'Invalid or oversized embedded images ({count}) replaced by their alt text.',
    '無効な画像または大きすぎる埋め込み画像 {count} 件を代替テキストに置き換えました。',
  ],
  '为保护隐私，未载入 {count} 张外部图片': [
    'External images omitted for privacy ({count}).',
    'プライバシー保護のため、外部画像を {count} 件読み込みませんでした。',
  ],
  '有 {count} 条公式无法排版，已保留源码': [
    'Unrendered equations ({count}) are shown as source.',
    '数式を {count} 件表示できなかったため、ソースを残しました。',
  ],
  'Mermaid 图表': ['Mermaid diagram', 'Mermaid 図'],
  '有 {count} 张 Mermaid 图表无法绘制，已保留源码': [
    'Unrendered Mermaid diagrams ({count}) are shown as source.',
    'Mermaid 図を {count} 件描画できなかったため、ソースを残しました。',
  ],
  '有 {count} 张 Mermaid 图表超出导出限制，已保留源码': [
    'Mermaid diagrams exceeding export limits ({count}) are shown as source.',
    'Mermaid 図が {count} 件書き出し制限を超えたため、ソースを残しました。',
  ],
  当前环境不支持安全导出: [
    'This environment does not support secure export.',
    'この環境では安全に書き出すことができません。',
  ],
  无法处理文章内容: ['Unable to process the document.', '文書を処理できません。'],
  导出已取消: ['Export cancelled.', '書き出しをキャンセルしました。'],
  公式字体加载失败: ['Could not load math fonts.', '数式フォントを読み込めません。'],
  公式过长: ['The equation is too long.', '数式が長すぎます。'],
  打印文档: ['Print document', '文書を印刷'],
  打印准备超时: ['Print preparation timed out.', '印刷の準備がタイムアウトしました。'],
  无法载入打印文档: ['Unable to load the document for printing.', '印刷する文書を読み込めません。'],
  无法打开打印视图: ['Unable to open print preview.', '印刷プレビューを開けません。'],
} as const

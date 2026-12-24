import { getLocale } from '../../src/i18n'
import { preferred } from '../lang'

const words = {
  home: ['Back to Folby', '返回官网', 'ホームへ'],
  notebook: ['Notebook', '浏览器手记', 'ノート'],
  local: ['Stored in this browser only', '数据仅保存在当前浏览器', 'このブラウザにのみ保存'],
  privacy: [
    'Clearing site data removes your notebook. Export important work regularly.',
    '清除网站数据会移除文稿，请定期导出重要内容。',
    'サイトデータを消去すると文書も削除されます。大切な文書は定期的に書き出してください。',
  ],
  download: ['Get Folby', '下载客户端', 'ダウンロード'],
  import: ['Import Markdown', '导入 Markdown', 'Markdown を読み込む'],
  export: ['Download Markdown', '下载 Markdown', 'Markdown をダウンロード'],
  del: ['Delete document', '删除文稿', '文書を削除'],
  erase: [
    'This also removes its local version history.',
    '同时删除此文稿的本地历史版本。',
    'この文書のローカル履歴も削除します。',
  ],
  invalid: [
    'Use a valid filename and UTF-8 text.',
    '请使用有效的文件名和 UTF-8 文本。',
    '有効なファイル名と UTF-8 テキストを使用してください。',
  ],
  exists: [
    'Name already in use. Choose a different name.',
    '文稿已存在，请换一个名字。',
    '同名の文書があります。別の名前を選んでください。',
  ],
  missing: [
    'Document or image not found in this browser.',
    '当前浏览器中找不到该文稿或图片。',
    'このブラウザに文書または画像が見つかりません。',
  ],
  size: [
    'Limit exceeded. Import files up to 16 MiB each, 64 MiB in total.',
    '超过限制。每个文件最多 16 MiB，一次共 64 MiB。',
    'ファイルは各 16 MiB、合計 64 MiB までです。',
  ],
  image: [
    'Choose a PNG, JPEG, WebP, GIF or AVIF image.',
    '请选择 PNG、JPEG、WebP、GIF 或 AVIF 图片。',
    'PNG、JPEG、WebP、GIF、AVIF から選んでください。',
  ],
  blocked: [
    'Save pending edits, close other tabs and try again.',
    '请先保存修改，关闭其他标签页后重试。',
    '変更を保存し、他のタブを閉じて再試行してください。',
  ],
  storage: [
    'Browser storage unavailable or full. Download your work before leaving.',
    '浏览器存储不可用或已满，离开前请下载文稿。',
    '保存容量が不足しているか、利用できません。移動前に文書をダウンロードしてください。',
  ],
  guide: ['Writing Guide.md', '写作指南.md', '執筆ガイド.md'],
  title: ['Morning Lake.md', '湖上清晨.md', '湖の朝.md'],
  lead: [
    'By the time I reached the landing, the boatman had untied the rope. One push of his pole and the lights along the shore broke into a hundred little stars.',
    '天还没亮，渡口已经有人了。船工用竹篙轻轻一点，岸上的灯便在水里碎成了几百颗星。',
    '夜が明ける前から、渡し場には人がいた。船頭が竹竿で軽く押すと、岸の灯りは水面で幾百もの星に砕けた。',
  ],
  lake: ['A boat on the lake', '湖上小舟', '湖面の小舟'],
  section: ['On the water', '雾起时', '霧の中で'],
  prose: [
    'The mountains looked like green paper, folded over and over. We rowed in silence, listening to water drip from the oars.',
    '我们往湖心划去。远山一层压着一层，像是有人把一张青绿的纸折了又折。谁也没有说话，偶尔有水珠从桨尖落下。',
    '山々は、何度も折り返した緑色の紙に見えた。黙って舟をこぎ、櫂から落ちる水の音を聞いた。',
  ],
  quote: [
    'You have to see a mountain twice. Once before the sun comes up, and once just after.',
    '一座山要看两次。一次在天亮前，一次在阳光落下来的时候。',
    '山は二度見るといい。日の出前と、光が届いた直後に。',
  ],
  tools: ['Try a few edits', '试着动笔', '書いてみよう'],
  hint: [
    'Click a sentence and make it yours. Type **/** on a new line to insert a block, or press **Ctrl + /** to see the Markdown.',
    '点进段落就能修改。在空行输入 **/** 插入内容，按 **Ctrl + /** 查看 Markdown 源码。',
    '文をクリックして編集します。空行に **/** を入力するとブロックを挿入できます。**Ctrl + /** でソースを表示します。',
  ],
  task: ['Send the boatman a print', '给船工寄一张照片', '船頭さんに写真を送る'],
  table: ['Time | Field notes', '时间 | 随笔', '時刻 | メモ'],
  exportHint: [
    'Import copies a UTF-8 file into this notebook. Save with Ctrl + S. Download Markdown for the text, or export a ZIP to include images. External images and uploads are disabled.',
    '导入会将 UTF-8 文本复制到此手记。按 Ctrl + S 保存，下载 Markdown 可带走原文，选择「导出 Markdown 和图片」可打包本地图片。在线版不加载外部图片，也不提供图床上传。',
    'UTF-8 ファイルをノートにコピーします。Ctrl + S で保存できます。本文は Markdown、画像を含める場合は ZIP で書き出します。外部画像の表示とアップロードは無効です。',
  ],
} as const

export function word(key: keyof typeof words, lang = preferred([getLocale()])): string {
  return words[key][{ en: 0, zh: 1, ja: 2 }[lang]]
}
export function samples(language: Parameters<typeof word>[1]) {
  const w = (key: keyof typeof words) => word(key, language)
  const table =
    '| ' +
    w('table') +
    ' |\n| --- | --- |\n| 05:10 | ' +
    w('lake') +
    ' |\n| 06:05 | ' +
    w('section') +
    ' |'
  const chart = [
    '```mermaid',
    'flowchart LR',
    '    A["' + w('title').slice(0, -3) + '"] --> B["' + w('section') + '"] --> C["' + w('lake') + '"]',
    '```',
  ].join('\n')
  const doc = (name: string, blocks: string[]) => ({
    name,
    bom: false,
    eol: 'LF' as const,
    text: ['# ' + name.slice(0, -3), ...blocks].join('\n\n') + '\n',
  })
  return [
    doc(w('title'), [
      w('lead'),
      '![' + w('lake') + '](assets/lake.webp)',
      '## ' + w('section'),
      w('prose'),
      '> ' + w('quote'),
      '## ' + w('tools'),
      w('hint'),
      '- [ ] ' + w('task'),
      table,
      chart,
    ]),
    doc(w('guide'), [
      w('hint'),
      w('exportHint'),
      '## Markdown',
      table,
      '## KaTeX',
      '$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$',
      '## Mermaid',
      chart,
      '> ' + w('privacy'),
    ]),
  ]
}

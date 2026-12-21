// Reuse the same publication code that desktop users invoke. No remote assets.
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'

const out = process.argv[2] ?? 'release'
const { productName, version } = JSON.parse(await readFile('src-tauri/tauri.conf.json', 'utf8'))
const content = await Promise.all(
  ['GUIDE', 'LINUX'].map((name) => readFile('docs/' + name + '.md', 'utf8')),
)
const markdown = content
  .join('\n\n---\n\n')
  .replaceAll('(LINUX.md)', '(#folby-linux-版)')
  .replaceAll('(GUIDE.md)', '(#folby-使用手册)')
const dom = new JSDOM('')
globalThis.window = dom.window
globalThis.document = dom.window.document
const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
})
try {
  const { exportHtml } = await server.ssrLoadModule('/src/publish/index.ts')
  const { html: article, warnings } = await exportHtml(markdown, {
    title: productName + ' ' + version + ' · 使用手册',
    toc: true,
    theme: 'auto',
    resolveImage: async (src) => {
      assert.match(src, /^screenshots\/[a-z-]+\.png$/)
      return 'data:image/png;base64,' + (await readFile(resolve('docs', src))).toString('base64')
    },
  })
  assert.deepEqual(warnings, [])
  const logo = (await readFile('src-tauri/icons/128x128.png')).toString('base64')
  const shortcuts = `<header class="book-nav"><span><img width="30" height="30" src="data:image/png;base64,${logo}" alt="">${productName}　${version}</span>
    <a href="#h-folby-使用手册">使用手册</a><a href="#h-编辑与排版">编辑与排版</a>
    <a href="#h-folby-linux-版">Linux</a><a href="#h-保存与恢复">保存与恢复</a></header>`
  const theme = `
    .book-nav{font-family:var(--sans);font-size:14px;display:flex;align-items:center;justify-content:center;gap:22px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding:0 0 20px;margin:0 0 34px;color:var(--ink)}
    .book-nav span{display:flex;align-items:center;gap:10px;margin-right:auto;font-size:16px;font-weight:600}
    .book-nav a{color:var(--ink);text-decoration:none}
    .book-nav a:hover,.book-nav a:focus{color:var(--accent);text-decoration:underline}
    @media(max-width:580px){.book-nav{gap:12px;justify-content:flex-start}.book-nav span{width:100%}}
    @media print{.book-nav{display:none}}
  `
  const html = article.replace('</style>', theme + '</style>').replace('<body>', '<body>' + shortcuts)
  const parsed = new JSDOM(html)
  const doc = parsed.window.document
  assert.equal(doc.querySelectorAll('script,iframe').length, 0)
  assert.ok(doc.querySelectorAll('img[src^="data:image/png"]').length >= 4)
  for (const a of doc.querySelectorAll('a[href^="#"]'))
    assert(doc.getElementById(a.getAttribute('href').slice(1)), a.outerHTML)
  await mkdir(out, { recursive: true })
  for (const lang of ['en', 'ja']) {
    const source = await readFile('docs/GUIDE.' + lang + '.md', 'utf8')
    const { setLocale } = await server.ssrLoadModule('/src/i18n.ts')
    setLocale(lang)
    const localized = await exportHtml(source, { toc: true, lang, theme: 'auto' })
    assert.deepEqual(localized.warnings, [])
    const extra = new JSDOM(localized.html)
    const doc = extra.window.document
    assert.equal(doc.documentElement.lang, lang)
    assert.equal(doc.querySelectorAll('script,iframe').length, 0)
    for (const a of doc.querySelectorAll('a[href^="#"]'))
      assert(doc.getElementById(a.getAttribute('href').slice(1)), a.outerHTML)
    await writeFile(
      resolve(out, productName + '_' + version + '_guide_' + lang + '.html'),
      localized.html,
    )
    extra.window.close()
  }
  const file = resolve(out, productName + '_' + version + '_handbook.html')
  await writeFile(file, html)
  console.log('Generated', file, doc.querySelectorAll('a').length, 'links')
} finally {
  await server.close()
  dom.window.close()
}

import DOMPurify from 'dompurify'
import { productName } from '../../src-tauri/tauri.conf.json'
import { getLocale, t } from '../i18n'
import { type Heading, parse, plainText } from './parser'
import { checkCancellation, prepareDiagrams } from './diagrams'
import { titleForPrint, saveNativePdf, prepareSystemPrint, type PrintOptions } from './pdf'
import stylesheet from './article.css?raw'
import darkPalette from './dark.css?raw'

export type PublishPhase = 'images' | 'diagrams' | 'render'
type Progress = (phase: PublishPhase, current: number, total: number) => void

export interface PublishOptions {
  title?: string
  /** A local Markdown URL goes in, a raster image data URL comes back. */
  resolveImage?: (src: string) => Promise<string | null | undefined>
  /** Check bytes and image dimensions via the native raster reader. */
  validateDataImage?: (dataUrl: string) => Promise<boolean>
  toc?: boolean
  theme?: 'light' | 'dark' | 'paper' | 'auto' | 'system'
  font?: 'sans' | 'serif' | 'kai' | 'mono'
  lang?: string
  signal?: AbortSignal
  /** Counts unique raster sources, diagram occurrences and Markdown tokens, respectively. */
  onProgress?: Progress
}

type Escape = (text: string) => string
type Images = Map<string, string | null>
const MAX_IMAGE_BYTES = 128 * 1024 * 1024
const MAX_RASTER_BASE64 = Math.ceil((16 * 1024 * 1024) / 3) * 4

// Each HTML file is a complete offline document. External links can be opened
// deliberately, but reading or printing must never contact the network.
const policy =
  "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
const embeddedImage = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/]+={0,2}$/i

function externalImage(src: string) {
  let decoded: string
  try {
    decoded = decodeURIComponent(src).trim()
  } catch {
    decoded = src.trim()
  }
  return (
    /^[\\/]{2}/.test(decoded) || (/^[a-z][\w+.-]*:/i.test(decoded) && !/^[a-z]:[\\/]/i.test(decoded))
  )
}

function reporter(handler?: Progress): Progress {
  if (!handler) return () => {}
  let last = 0
  return (phase, current, total) => {
    if (!total) return
    const now = performance.now()
    if (current === 0 || current === total || now - last >= 40) {
      handler(phase, current, total)
      last = now
    }
  }
}

async function embedImages(
  sources: Map<string, number>,
  options: PublishOptions,
  warnings: string[],
  report: Progress,
) {
  const { resolveImage, validateDataImage, signal } = options
  const images: Images = new Map()
  let external = 0
  let missing = 0
  let invalid = 0
  let size = 0
  for (const [src, uses] of sources) {
    report('images', images.size, sources.size)
    checkCancellation(signal)
    const inline = /^data:/i.test(src)
    let data: string | undefined | null
    if (inline) {
      // Skip decodeURIComponent for large base64 payloads. Never pass an
      // embedded URL through the path resolver, even on validation failure.
      if (src.length - src.indexOf(',') - 1 <= MAX_RASTER_BASE64 && embeddedImage.test(src)) {
        try {
          if (!validateDataImage || (await validateDataImage(src))) data = src
        } catch {
          /* A failed native preflight also means we cannot show this image. */
        }
      }
    } else if (externalImage(src)) {
      external++
      images.set(src, null)
      continue
    } else if (src && resolveImage) {
      try {
        const local = await resolveImage(src)
        if (local && embeddedImage.test(local)) data = local
      } catch {
        /* Keep the alt text in the article. */
      }
    }
    checkCancellation(signal)
    if (data) {
      // One data URI per occurrence. A repeated large image can otherwise
      // exhaust the WebView while serializing the output for IPC.
      size += data.length * uses
      if (size > MAX_IMAGE_BYTES) throw new Error(t('内嵌图片数据超过 128 MiB，请压缩图片后再试'))
      images.set(src, data)
    } else {
      if (inline) invalid++
      else missing++
      images.set(src, null)
    }
  }
  report('images', images.size, sources.size)
  if (missing)
    warnings.push(t('有 {count} 张本地图片无法嵌入，请检查文件与访问权限', { count: missing }))
  if (invalid) warnings.push(t('有 {count} 张内嵌图片无效或过大，已保留替代文字', { count: invalid }))
  if (external) warnings.push(t('为保护隐私，未载入 {count} 张外部图片', { count: external }))
  return { images, size }
}

function toc(headings: Heading[], escape: Escape) {
  const items =
    headings[0]?.level === 1 && headings.slice(1).every((h) => h.level > 1)
      ? headings.slice(1)
      : headings
  if (items.length < 2) return ''
  let i = 0
  function level(parent: number): string {
    let result = ''
    while (i < items.length && items[i].level > parent) {
      const h = items[i++]
      const children = level(h.level)
      result += `<li><a href="#${h.id}">${escape(h.label)}</a>${children}</li>`
    }
    return result ? `<ol>${result}</ol>` : ''
  }
  return `<nav aria-label="${escape(t('文章目录'))}"><details open><summary>${escape(t('目录'))}</summary>${level(0)}</details></nav>`
}

function cleanArticle(markup: string, images: string[]) {
  if (!DOMPurify.isSupported) throw new Error(t('当前环境不支持安全导出'))
  // Sanitize first. Attach only verified data images to the inert document,
  // so the parser never sees untrusted network URLs or huge base64 attributes.
  const clean = DOMPurify.sanitize(markup, {
    RETURN_DOM: true,
    USE_PROFILES: { html: true, mathMl: true, svg: true },
    FORBID_TAGS: ['style', 'form', 'image', 'foreignObject', 'use', 'audio', 'video'],
    FORBID_ATTR: ['src', 'srcset', 'name', 'xlink:href', 'autofocus', 'ping', 'target'],
  })
  if (!clean) throw new Error(t('无法处理文章内容'))
  if (images.length) {
    for (const img of clean.querySelectorAll('img')) {
      const data = images[Number(img.dataset.image)]
      if (data) img.setAttribute('src', data)
      img.removeAttribute('data-image')
    }
  }
  return clean.innerHTML
}

// Sanitize complete outer blocks, never arbitrary HTML substrings. Block
// nesting covers lists, quotes, tables and the trailing footnotes section.
// Math needs smaller batches because each formula expands into many nodes.
async function renderArticle(
  { md, env, tokens }: ReturnType<typeof parse>,
  references: string[],
  report: Progress,
  signal?: AbortSignal,
) {
  const parts: string[] = []
  let start = 0
  let depth = 0
  let weight = 0
  let since = performance.now()
  report('render', 0, tokens.length)
  checkCancellation(signal)
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    depth += token.nesting
    weight += token.type === 'math_block' ? 64 : 1
    if (token.children) {
      for (const child of token.children)
        weight += child.type === 'math_inline' || child.type === 'math_block' ? 64 : 1
    }
    const end = i + 1
    if (end < tokens.length && (depth || weight < 2048)) continue
    const batch = !start && end === tokens.length ? tokens : tokens.slice(start, end)
    const markup = md.renderer.render(batch, md.options, env)
    parts.push(cleanArticle(markup, references))
    references.length = 0
    report('render', end, tokens.length)
    if (end < tokens.length && (!start || performance.now() - since >= 24)) {
      // A microtask alone would starve input and painting on long documents.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      since = performance.now()
    }
    checkCancellation(signal)
    start = end
    weight = 0
  }
  return parts.join('')
}

export async function exportHtml(markdown: string, options: PublishOptions = {}) {
  checkCancellation(options.signal)
  const warnings: string[] = []
  const report = reporter(options.onProgress)
  const doc = parse(markdown)
  const { md, headings } = doc
  const escape = md.utils.escapeHtml
  const [math, code, { images, size }] = await Promise.all([
    doc.math ? import('./math') : undefined,
    doc.code ? import('./highlight') : undefined,
    embedImages(doc.images, options, warnings, report),
  ])
  checkCancellation(options.signal)
  if (code) {
    await code.prepareCode(doc.tokens, options.signal)
    checkCancellation(options.signal)
  }
  const charts = await prepareDiagrams(
    doc.diagrams,
    {
      theme: options.theme === 'dark' ? 'dark' : 'light',
      availableBytes: MAX_IMAGE_BYTES - size,
      signal: options.signal,
      onProgress: (current, total) => report('diagrams', current, total),
    },
    warnings,
  )
  checkCancellation(options.signal)

  const rules = md.renderer.rules
  const references: string[] = []
  rules.image = (tokens, i) => {
    const token = tokens[i]
    const src = String(token.attrGet('src') || '')
    const alt = plainText(token.children)
    const data = images.get(src)
    if (!data)
      return `<span class="missing" role="img">${escape(t('{name}（未嵌入）', { name: alt || t('图片') }))}</span>`
    const title = token.attrGet('title')
    const tooltip = title ? ` title="${escape(String(title))}"` : ''
    return `<img data-image="${references.push(data) - 1}" alt="${escape(alt)}"${tooltip}>`
  }

  let invalid = 0
  if (math) {
    // Per-document cache for common symbols and repeated equations. Keep
    // the expanded HTML bounded and pass every batch through DOMPurify.
    const cache = new Map<string, string>()
    let remaining = 1024 * 1024
    rules.math_block = rules.math_inline = (tokens, i) => {
      const token = tokens[i]
      const block = token.type === 'math_block'
      try {
        const key = token.type + ':' + token.content
        const cached = cache.get(key)
        if (cached) return cached
        const output = math.typeset(token.content, block)
        const cost = key.length + output.length
        if (cost <= remaining) {
          cache.set(key, output)
          remaining -= cost
        }
        return output
      } catch {
        invalid++
        const tag = block ? 'pre' : 'code'
        return `<${tag} class="math-error">${escape(token.content)}</${tag}>`
      }
    }
  }
  rules.fence = (tokens, i) => {
    const chart = charts.get(tokens[i])
    if (chart) {
      const index = references.push(chart.uri) - 1
      return `<figure class="diagram"><img data-image="${index}" alt="${escape(chart.alt)}"></figure>\n`
    }
    const { info, content } = tokens[i]
    const tag = info.trim().split(/\s+/, 1)[0].toLowerCase()
    const lang = /^[\w.+#-]{1,32}$/.test(tag) ? tag : ''
    const highlighted = code?.highlight(content, lang)
    const badge = lang ? `<span class="language">${escape(lang)}</span>` : ''
    return `<pre>${badge}<code>${highlighted || escape(content)}</code></pre>\n`
  }

  const body = await renderArticle(doc, references, report, options.signal)
  if (invalid) warnings.push(t('有 {count} 条公式无法排版，已保留源码', { count: invalid }))
  const navigation = options.toc === false ? '' : toc(headings, escape)
  const title = options.title?.trim() || headings[0]?.label || t('未命名文档')
  const lang = options.lang || getLocale()
  const theme = options.theme === 'system' ? 'auto' : options.theme || 'light'
  // Static color values work in older WKWebViews. Restrict the dark palette
  // to screens so printing a saved page always uses light paper.
  const palette =
    theme === 'dark'
      ? `@media screen { ${darkPalette} }`
      : theme === 'auto'
        ? `@media screen and (prefers-color-scheme: dark) { ${darkPalette} }`
        : ''
  const font = options.font || 'sans'
  const article =
    navigation && body.startsWith('<h1 ')
      ? body.replace('</h1>', () => '</h1>' + navigation)
      : navigation + body
  const html = `<!doctype html>
<html lang="${escape(lang)}" data-theme="${escape(theme)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${escape(productName)}">
<meta name="referrer" content="no-referrer">
<meta http-equiv="x-dns-prefetch-control" content="off">
<title>${escape(title)}</title>
<style>${math?.styles || ''}
${stylesheet}
${palette}</style>
</head>
<body>
<main><article data-font="${escape(font)}">${article}</article></main>
</body>
</html>
`
  return { html, warnings }
}

let releasePrintFrame: (() => void) | undefined

async function loadPrintTarget(frame: HTMLIFrameElement, html: string, signal?: AbortSignal) {
  checkCancellation(signal)
  let timer = 0
  let cancel: (() => void) | undefined
  try {
    const pending = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException(t('导出已取消'), 'AbortError'))
      signal?.addEventListener('abort', cancel, { once: true })
      timer = window.setTimeout(() => reject(new Error(t('打印准备超时'))), 30000)
    })
    const loaded = new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve()
      frame.onerror = () => reject(new Error(t('无法载入打印文档')))
      frame.srcdoc = html
      document.body.appendChild(frame)
    })
    await Promise.race([loaded, pending])
    const target = frame.contentWindow
    if (!target?.document.querySelector('article')) throw new Error(t('无法打开打印视图'))
    // Include math font layout in the same timeout and cancellation window.
    target.document.body.getBoundingClientRect()
    await Promise.race([target.document.fonts.ready, pending])
    checkCancellation(signal)
    return target
  } finally {
    clearTimeout(timer)
    if (cancel) signal?.removeEventListener('abort', cancel)
    frame.onload = frame.onerror = null
  }
}

/** Open the system print dialog with this article only, never the editor chrome. */
export async function printMarkdown(markdown: string, options: PublishOptions & PrintOptions = {}) {
  const { html, warnings } = await exportHtml(markdown, { ...options, toc: false, theme: 'light' })
  const frame = document.createElement('iframe')
  frame.title = t('打印文档')
  frame.setAttribute('aria-hidden', 'true')
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px;height:100vh;border:0'
  let timer = 0
  const discard = () => {
    clearTimeout(timer)
    frame.remove()
    if (releasePrintFrame === discard) releasePrintFrame = undefined
  }
  try {
    const target = await loadPrintTarget(frame, html, options.signal)
    checkCancellation(options.signal)
    const name = titleForPrint(target.document, options.sourceName || options.title)
    target.document.title = name
    if (options.exportPdf) {
      try {
        const path = await saveNativePdf(target.document, name, options.exportPdf, options.signal)
        return { warnings, path }
      } finally {
        discard()
      }
    }
    // Some WebView builds omit afterprint on cancel. Retain at most one
    // fallback frame; removing it immediately can interrupt print preview.
    releasePrintFrame?.()
    releasePrintFrame = discard
    timer = window.setTimeout(discard, 300000)
    target.addEventListener(
      'afterprint',
      () => {
        window.setTimeout(discard, 0)
      },
      { once: true },
    )
    prepareSystemPrint(target.document)
    const prior = document.title
    document.title = name
    try {
      target.print()
    } finally {
      if (document.title === name) document.title = prior
    }
  } catch (error) {
    discard()
    throw error
  }
  return { warnings, path: undefined }
}

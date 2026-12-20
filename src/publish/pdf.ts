import { t } from '../i18n'
import { checkCancellation } from './diagrams'

export interface PrintOptions {
  sourceName?: string
  /** Only a suggestion is passed to the native picker, never a path. */
  exportPdf?: (name: string) => Promise<string | null>
}

function cleanTitle(raw: string) {
  const safe = raw
    .slice(0, 2048)
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\s\x00-\x1f\x7f<>:"/\\|?*]+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .replace(/\.pdf$/i, '')
  let name = ''
  for (const c of safe) {
    if (name.length + c.length > 120) break
    name += c
  }
  name = name.replace(/[. ]+$/g, '')
  if (/^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(name))
    name = '_' + name
  return name
}

/** Read the already sanitised article. Quoted examples, front matter and
 * code samples cannot override the suggested document name. */
export function titleForPrint(doc: Document, sourceName = '') {
  for (const selector of ['article > h1', 'article > :is(h2,h3,h4,h5,h6)']) {
    for (const heading of doc.querySelectorAll(selector)) {
      const copy = heading.cloneNode(true) as HTMLElement
      // The visual and accessibility trees in KaTeX repeat the same math.
      for (const math of copy.querySelectorAll('.katex')) {
        const tex = math.querySelector('annotation')?.textContent
        if (tex) math.replaceWith(tex)
      }
      const title = cleanTitle(copy.textContent ?? '')
      if (title) return title
    }
  }
  const file = sourceName.split(/[\\/]/).pop() ?? ''
  return cleanTitle(file.replace(/\.(?:md|markdown|mdown|mkdn?|mdx|txt)$/i, '')) || t('未命名文档')
}

// In the browser print dialog automatic margin text can include the local
// WebView URL, date and window title. Ask for an empty page margin and put
// the paper padding on each fragment of the article instead. Printer and
// browser preferences still take precedence on the system-print route.
export function prepareSystemPrint(doc: Document) {
  const style = doc.createElement('style')
  style.textContent =
    '@page { margin:0 } @media print { body { max-width:none; padding:20mm 18mm 22mm; -webkit-box-decoration-break:clone; box-decoration-break:clone; } }'
  doc.head.append(style)
}

// WebView2 PrintToPdf prints the top-level document. A fixed-height frame
// would clip a long article to one screen. Mount the offline article as a
// normal print flow, isolated from the app's typography in a shadow tree.
const printLayout = `
@media screen {
  #folby-pdf { display:block; position:fixed; top:0; left:-10000px; width:188mm; pointer-events:none; }
}
@media print {
  html,body {
    width:auto !important; height:auto !important; min-height:0 !important;
    margin:0 !important; padding:0 !important; position:static !important;
    background:#fff !important; color-scheme:light !important;
    overflow:visible !important; display:block !important;
  }
  body > :not(#folby-pdf), body::before, body::after, dialog::backdrop {
    display:none !important;
  }
  #folby-pdf {
    display:block !important; user-select:text; -webkit-user-select:text;
    font:16px/normal sans-serif; color:#222; background:#fff;
  }
}
@page { size:A4; margin:16mm 11mm 18mm; }
`

export async function saveNativePdf(
  article: Document,
  title: string,
  save: NonNullable<PrintOptions['exportPdf']>,
  signal?: AbortSignal,
) {
  checkCancellation(signal)
  const main = article.querySelector('main')
  const styles = article.querySelector('style')
  if (!main || !styles?.sheet || document.getElementById('folby-pdf'))
    throw new Error(t('无法打开打印视图'))
  const host = document.createElement('div')
  host.id = 'folby-pdf'
  host.inert = true
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = (styles.textContent ?? '').replaceAll(':root', 'html')
  const html = document.createElement('html')
  html.lang = article.documentElement.lang
  const body = document.createElement('body')
  // WebView2 already reserves the page margin. Let the content end at
  // the last line, otherwise trailing body padding can create a blank page.
  body.style.paddingBottom = '0'
  html.append(body)
  shadow.append(style, html)
  const outside = document.createElement('style')
  // Chromium registers font faces at document scope. Only copy the built-in
  // data fonts from our generated stylesheet, never user Markdown as CSS.
  outside.textContent =
    Array.from(styles.sheet.cssRules)
      .filter((rule) => rule.type === CSSRule.FONT_FACE_RULE)
      .map((rule) => rule.cssText)
      .join('\n') + printLayout
  let prior: string | undefined
  let timer = 0
  let cancel: (() => void) | undefined
  try {
    document.head.append(outside)
    body.append(document.adoptNode(main))
    document.body.append(host)
    body.getBoundingClientRect()
    const pending = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException(t('导出已取消'), 'AbortError'))
      signal?.addEventListener('abort', cancel, { once: true })
      timer = window.setTimeout(() => reject(new Error(t('打印准备超时'))), 30000)
    })
    const media = Promise.all(
      Array.from(body.querySelectorAll('img'), async (image) => {
        try {
          await image.decode()
        } catch {
          throw new Error(t('无法载入打印文档'))
        }
      }),
    )
    await Promise.race([Promise.all([document.fonts.ready, media]), pending])
    checkCancellation(signal)
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel!)
    prior = document.title
    document.title = title
    return await save(title + '.pdf')
  } finally {
    clearTimeout(timer)
    if (cancel) signal?.removeEventListener('abort', cancel)
    host.remove()
    outside.remove()
    if (prior !== undefined && document.title === title) document.title = prior
  }
}

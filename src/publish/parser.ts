import MarkdownIt, { type Delimiter, type StateBlock, type StateInline, type Token } from 'markdown-it'
import footnotes from 'markdown-it-footnote'
import { quotePrefix } from '../table-quote.ts'
import { tableFormula } from '../table-math.ts'
import { isDiagramLanguage } from '../diagrams/limits.ts'
import { namedAnchor } from '../markdown-syntax.ts'

// Use markdown-it's delimiter stack so code spans, escaped markers and nested
// emphasis inside highlights keep their normal Markdown meaning.
function mark(state: StateInline, silent: boolean) {
  const { src, pos } = state
  if (silent || (src[pos] !== '=' && src[pos] !== '<')) return false
  const marker = src.startsWith('==', pos)
    ? '=='
    : src.startsWith('<u>', pos)
      ? '<u>'
      : src.startsWith('</u>', pos)
        ? '</u>'
        : ''
  if (!marker) return false
  const part = state.push('text', '', 0)
  part.content = marker
  state.pos += marker.length
  state.delimiters.push({
    marker: src.charCodeAt(pos),
    length: 0,
    token: state.tokens.length - 1,
    end: -1,
    open: marker === '==' ? state.pos < state.posMax && !/\s/.test(src[state.pos]) : marker === '<u>',
    close: marker === '==' ? pos > 0 && !/\s/.test(src[pos - 1]) : marker === '</u>',
  })
  return true
}

function applyMarks(state: StateInline) {
  function resolve(list: Delimiter[]) {
    for (const delimiter of list) {
      if (delimiter.end < 0) continue
      const tag = delimiter.marker === 61 ? 'mark' : delimiter.marker === 60 ? 'u' : ''
      if (!tag) continue
      const first = state.tokens[delimiter.token]
      const last = state.tokens[list[delimiter.end].token]
      Object.assign(first, { type: tag + '_open', tag, nesting: 1, content: '' })
      Object.assign(last, { type: tag + '_close', tag, nesting: -1, content: '' })
    }
  }
  resolve(state.delimiters)
  for (const info of state.tokens_meta) {
    if (info?.delimiters) resolve(info.delimiters)
  }
}

function inlineMath(state: StateInline, silent: boolean) {
  const { pos, posMax, src } = state
  if (src[pos] !== '$' || src[pos - 1] === '$' || /[\s$]/.test(src[pos + 1])) return false
  if (/^\$\d+(?:[.,]\d+)?[,，、。!！?？:：;；](?:\s|$)/.test(src.slice(pos, pos + 48))) return false
  // Bound the search to one line and never eat prices like "$5 and $6".
  for (let end = pos + 1; end < Math.min(posMax, pos + 8192); end++) {
    if (src[end] === '\n') break
    if (src[end] === '\\') {
      end++
      continue
    }
    if (src[end] !== '$') continue
    if (/\s/.test(src[end - 1]) || /[\d$]/.test(src[end + 1])) return false
    if (!silent) state.push('math_inline', '', 0).content = src.slice(pos + 1, end)
    state.pos = end + 1
    return true
  }
  return false
}

// Markdown-it calls every block terminator again while scanning paragraphs.
// Remember a proven unmatched suffix so a long run of "$$123" stays linear.
const unmatched = new WeakMap<StateBlock, { from: number; to: number }>()

function blockMath(state: StateBlock, line: number, last: number, silent: boolean) {
  const offset = state.bMarks[line] + state.tShift[line]
  if (!state.src.startsWith('$$', offset) || state.sCount[line] - state.blkIndent >= 4) return false
  const start = state.src.slice(offset + 2, state.eMarks[line]).trim()
  let end = line
  if (!start.endsWith('$$')) {
    const miss = unmatched.get(state)
    if (miss && miss.from <= line && last <= miss.to) return false
    for (end++; end < last; end++) {
      if (!state.isEmpty(end) && state.sCount[end] < state.blkIndent) return false
      const text = state.src.slice(state.bMarks[end] + state.tShift[end], state.eMarks[end])
      if (text.trimEnd().endsWith('$$')) break
    }
    if (end === last) {
      unmatched.set(state, { from: line, to: last })
      return false
    }
  }
  if (silent) return true
  const token = state.push('math_block', '', 0)
  token.content = state
    .getLines(line, end + 1, state.blkIndent, false)
    .trim()
    .slice(2, -2)
    .trim()
  token.map = [line, end + 1]
  state.line = end + 1
  return true
}

type Translate = (label: '已完成' | '待完成' | '无标题') => string

function markdownParser(t: Translate) {
  const md = new MarkdownIt({ html: false, linkify: true }).use(footnotes)
  // The native raster reader also supports BMP and AVIF. Attribute
  // filtering and data URL validation run before any image is attached.
  const validate = md.validateLink.bind(md)
  md.validateLink = (url) => /^data:image\/(?:bmp|avif);base64,/i.test(url) || validate(url)
  md.inline.ruler.before('emphasis', 'mark', mark)
  md.inline.ruler2.before('emphasis', 'mark', applyMarks)
  md.inline.ruler.before('escape', 'math_inline', inlineMath)
  md.inline.ruler.before('html_inline', 'named_anchor', (state, silent) => {
    if (state.src[state.pos] !== '<') return false
    const match = namedAnchor(state.src.slice(state.pos, Math.min(state.posMax, state.pos + 640)))
    if (!match) return false
    if (!silent) state.push('named_anchor', 'span', 0).content = match[2]
    state.pos += match[0].length
    return true
  })
  md.renderer.rules.named_anchor = (tokens, i) => {
    const id = tokens[i].attrGet('id')
    return id ? '<span id="' + id + '"></span>' : ''
  }
  md.block.ruler.before('fence', 'math_block', blockMath, { alt: ['paragraph', 'blockquote', 'list'] })
  md.renderer.rules.task = (tokens, i) => {
    const checked = tokens[i].content === 'x'
    const label = md.utils.escapeHtml(checked ? t('已完成') : t('待完成'))
    return `<input class="task" disabled type="checkbox" aria-label="${label}"${checked ? ' checked' : ''}> `
  }
  md.renderer.rules.table_open = () => '<div class="table"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'
  return md
}

function withoutMetadata(source: string) {
  const text = source.replace(/^\uFEFF/, '')
  if (!text.startsWith('---')) return text
  const front = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(
    text.slice(0, 65536),
  )
  if (!front || !/^[^\s:#][^:\r\n]*:(?:\s|$)/m.test(front[1])) return text
  return text.slice(front[0].length)
}

// Check the raw cell to keep escaped markers and inline code literal.
function tablePreview(block: Token) {
  const children = block.children
  const first = children?.[0]
  if (!children) return
  const prefix = quotePrefix(block.content)
  const formula = tableFormula(block.content.slice(prefix.length))
  if (formula) {
    const math = new MarkdownIt.Token('math_block', '', 0)
    math.content = formula
    children.splice(0, children.length, math)
  } else if (prefix && first?.type === 'text' && first.content.startsWith(prefix)) {
    first.content = first.content.slice(prefix.length)
  } else return
  if (!prefix) return
  children.unshift(new MarkdownIt.Token('blockquote_open', 'blockquote', 1))
  children.push(new MarkdownIt.Token('blockquote_close', 'blockquote', -1))
}

function taskList(tokens: Token[], i: number) {
  if (tokens[i - 1]?.type !== 'paragraph_open' || tokens[i - 2]?.type !== 'list_item_open') return
  const children = tokens[i].children
  if (!children || children[0]?.type !== 'text') return
  const prefix = /^\[([ xX])\](?:[ \t]+|$)/.exec(children[0].content)
  if (!prefix || !tokens[i].content.startsWith(prefix[0])) return
  children[0].content = children[0].content.slice(prefix[0].length)
  const task = new MarkdownIt.Token('task', '', 0)
  task.content = prefix[1].toLowerCase()
  children.unshift(task)
  tokens[i - 2].attrJoin('class', 'task-item')
}

export function plainText(tokens: Token[] | null): string {
  if (!tokens) return ''
  return tokens
    .map((token) => {
      switch (token.type) {
        case 'hardbreak':
        case 'softbreak':
          return ' '
        case 'image':
          return plainText(token.children)
        case 'text':
        case 'math_inline':
        case 'code_inline':
          return token.content
        default:
          return ''
      }
    })
    .join('')
    .trim()
}

function slug(text: string) {
  return (
    text
      .replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-') || 'section'
  )
}

function normalizeLabel(label: string) {
  return label.normalize('NFC').trim().toLowerCase()
}

export type Heading = { id: string; level: number; label: string }

export function parse(markdown: string, t: Translate = (label) => label) {
  const md = markdownParser(t)
  const env = {}
  const tokens = md.parse(withoutMetadata(markdown), env)
  const headings: Heading[] = []
  const ids = new Set<string>()
  const captions = new Map<string, string>()
  const bookmarks = new Map<string, string>()
  const longSlugs = new Map<string, string>()
  const counts = new Map<string, number>()
  let math = false
  let code = false
  const diagrams: Token[] = []
  const images = new Map<string, number>()
  const links: Token[] = []
  for (let i = 0; i < tokens.length; i++) {
    const block = tokens[i]
    if (block.type === 'math_block') math = true
    if (block.type === 'fence' && block.info) {
      if (isDiagramLanguage(block.info)) diagrams.push(block)
      else code = true
    }
    if (block.type === 'inline') {
      const before = tokens[i - 1]?.type
      if (before === 'td_open' || before === 'th_open') tablePreview(block)
      else taskList(tokens, i)
    }
    for (const span of block.children ?? []) {
      if (span.type === 'named_anchor') {
        const key = normalizeLabel(span.content)
        if (!bookmarks.has(key)) {
          const id = 'anchor-' + (bookmarks.size + 1)
          span.attrSet('id', id)
          bookmarks.set(key, id)
        }
      }
      if (span.type === 'math_inline' || span.type === 'math_block') math = true
      if (span.type === 'image') {
        const url = String(span.attrGet('src') || '')
        images.set(url, (images.get(url) ?? 0) + 1)
        if (block.children?.length === 1 && tokens[i - 1]?.type === 'paragraph_open') {
          tokens[i - 1].attrJoin('class', 'figure')
        }
      }
      if (span.type === 'link_open') links.push(span)
    }
    if (block.type !== 'heading_open') continue
    const label = plainText(tokens[i + 1].children) || t('无标题')
    // Keep full text for display and lookup, but avoid giant URLs when a
    // whole paragraph is styled as a heading. Match Unicode code points.
    const caption = normalizeLabel(label)
    const full = slug(caption)
    const short = full.length > 96 ? full.match(/^.{1,96}/u)![0] : full
    const base = 'h-' + short
    let n = counts.get(base) ?? 0
    let id = n ? base + '-' + n : base
    while (ids.has(id)) id = base + '-' + ++n
    counts.set(base, n + 1)
    ids.add(id)
    if (!captions.has(caption)) captions.set(caption, id)
    if (full !== short && !longSlugs.has(full)) longSlugs.set(full, id)
    block.attrSet('id', id)
    if (block.level === 0) headings.push({ id, level: Number(block.tag[1]), label })
  }
  for (const token of links) {
    const href = String(token.attrGet('href') || '')
    if (href === '#') continue
    if (href.startsWith('#')) {
      let target = href.slice(1)
      try {
        target = decodeURIComponent(target)
      } catch {
        /* Literal '%' in anchor. */
      }
      // Prefer an existing generated anchor and then the author's original
      // caption. Slugification alone collapses e.g. "A/B" and "A+B".
      const caption = normalizeLabel(target)
      const bookmark = bookmarks.get(caption)
      if (bookmark) {
        token.attrSet('href', '#' + bookmark)
        continue
      }
      const name = slug(caption)
      const id = ids.has(target) ? target : (captions.get(caption) ?? longSlugs.get(name) ?? 'h-' + name)
      if (ids.has(id)) token.attrSet('href', '#' + id)
    } else if (/^(?:https?:\/\/|mailto:)/i.test(href)) {
      token.attrSet('rel', 'noopener noreferrer')
    } else {
      // Keep link text without exposing local paths or OS-specific protocols.
      token.attrs = null
    }
  }
  return { md, env, tokens, headings, math, code, images, diagrams }
}

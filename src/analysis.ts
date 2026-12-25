import type { Analysis, Heading } from './document'
import { withoutAnchors } from './markdown-syntax'

// One CJK character per unit, one Latin compound or number per unit. Avoid
// materializing a Markdown-free copy of the manuscript for each keystroke.
const words =
  /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]|[^\s\p{P}\p{S}\p{Z}\p{C}\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]+(?:[’'-][a-zA-Z]+)*/gu
const links = /\]\([^)\n]*\)/g
export function countWords(text: string) {
  const s = text
    .replace(links, ']')
    .replace(/^[ \t]*[-+*][ \t]+\[[xX ]\][ \t]+/gm, '')
    .replace(/^ {0,3}(?:\x60{3,}|~{3,}).*/gm, '')
  words.lastIndex = 0
  let count = 0
  while (words.test(s)) count++
  return count
}

interface Context {
  previous: string
  fence: string
  body: boolean
  front: number
}
type Metrics = Omit<Analysis, 'minutes' | 'truncated'>
interface Parsed extends Metrics {
  input: Context
  output: Context
  lines: number
  limit: number
  truncated: boolean
}
interface Piece {
  raw: string
  value?: Parsed
}
export interface Edit {
  from: number
  to: number
  insert: string
}

const pieceSize = 8192
const outlineLimit = 100_000
function pieces(text: string): Piece[] {
  const result: Piece[] = []
  let start = 0
  while (start < text.length) {
    const newline = text.indexOf('\n', start + pieceSize - 1)
    const end = newline < 0 ? text.length : newline + 1
    result.push({ raw: text.slice(start, end) })
    start = end
  }
  return result
}
function label(s: string) {
  // Keep pathological input, e.g. millions of unmatched '[', out of a
  // backtracking pattern. The outline only displays the beginning anyway.
  return withoutAnchors(s.slice(0, 1024))
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|~~|==|\x60/g, '')
    .trim()
    .slice(0, 256)
}
function scan(source: string, input: Context, limit: number): Parsed {
  let { fence, previous, body, front } = input
  let line = 0,
    total = 0,
    done = 0,
    paragraphs = 0,
    characters = 0,
    start = 0,
    truncated = false
  const headings: Heading[] = []
  const add = (level: number, name: string, pos: number, line: number) => {
    if (headings.length < limit) headings.push({ level, label: label(name), pos, line })
    else truncated = true
  }
  // Every non-final piece ends in a newline, with no fictitious blank
  // line introduced at the split. Setext headings may straddle pieces.
  while (start < source.length) {
    const lf = source.indexOf('\n', start)
    const raw = source.slice(start, lf < 0 ? source.length : lf)
    const here = start
    start = lf < 0 ? source.length : lf + 1
    line++
    if (here < front) continue
    const nonempty = raw.trim().length > 0
    if (nonempty && !body) paragraphs++
    body = nonempty
    for (let i = 0; i < raw.length; i++) {
      const value = raw.charCodeAt(i)
      if (value === 32 || value === 9 || value === 13 || (value > 127 && /\s/u.test(raw[i]))) continue
      if (value >= 0xd800 && value <= 0xdbff && raw.codePointAt(i)! > 0xffff) i++
      characters++
    }
    const marker = /^ {0,3}(\x60{3,}|~{3,}|\$\$)(.*)$/.exec(raw)
    if (marker) {
      if (!fence && (marker[1] !== '$$' || !marker[2].trim())) fence = marker[1]
      else if (fence && marker[1].startsWith(fence) && !marker[2].trim()) fence = ''
      previous = ''
      continue
    }
    if (fence) continue
    const title = /^ {0,3}(#{1,6})[ \t]+(.+)/.exec(raw)
    const underline = previous && /^ {0,3}(=+|-+)\s*$/.test(raw)
    if (title) {
      let name = title[2].trimEnd()
      if (name.endsWith('#')) {
        let n = name.length
        while (n > 0 && name[n - 1] === '#') n--
        if (n === 0 || /\s/.test(name[n - 1])) name = name.slice(0, n).trimEnd()
      }
      add(title[1].length, name, here, line)
    } else if (underline) add(raw.includes('=') ? 1 : 2, previous, here - previous.length - 1, line - 1)
    previous =
      title || underline || !nonempty || /^(?: {4}|\t| {0,3}(?:[-*+>#]|[0-9]+[.)])\s)/.test(raw)
        ? ''
        : raw
    const task = /^\s*(?:[-+*]|\d+[.)])\s+\[([ xX])\](?:\s|$)/.exec(raw)
    if (task) {
      total++
      if (task[1] !== ' ') done++
    }
  }
  return {
    input,
    lines: line,
    output: { previous, body, fence, front: Math.max(0, front - source.length) },
    headings,
    characters,
    words: countWords(source.slice(front)),
    total,
    done,
    paragraphs,
    truncated,
    limit,
  }
}
function compatible(a: Context, b: Context) {
  return a.body === b.body && a.fence === b.fence && a.front === b.front && a.previous === b.previous
}
function frontMatter(list: Piece[]) {
  if (!list.length || !list[0].raw.startsWith('---')) return 0
  let start = ''
  for (const p of list) {
    start += p.raw.slice(0, 65536 - start.length)
    if (start.length >= 65536) break
  }
  const m = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?=\n|$)/.exec(start)
  // An ordinary pair of thematic breaks should not suppress the text between them.
  return m && /^[^\s:#][^:\n]*:(?:\s|$)/m.test(m[1]) ? m[0].length : 0
}

export class Manuscript {
  private blocks: Piece[]
  private size: number
  scanned = 0
  constructor(text: string) {
    this.blocks = pieces(text)
    this.size = text.length
  }
  // Edits use UTF-16 positions in the pre-edit document, just as CodeMirror does.
  apply(edits: Edit[]) {
    if (!edits.length) return
    let end = 0
    for (const e of edits) {
      if (e.from < end || e.to < e.from || e.to > this.size) throw Error('统计文本位置已失效')
      end = e.to
    }
    const start = edits[0].from
    let left = 0,
      base = 0
    while (left < this.blocks.length && base + this.blocks[left].raw.length < start) {
      base += this.blocks[left++].raw.length
    }
    let right = left,
      n = base
    // Include the line following a deleted newline so it can rejoin.
    while (right < this.blocks.length && n <= end) n += this.blocks[right++].raw.length
    const origin = this.blocks
      .slice(left, right)
      .map((p) => p.raw)
      .join('')
    let position = base
    const changed: string[] = []
    for (const e of edits) {
      changed.push(origin.slice(position - base, e.from - base), e.insert)
      position = e.to
    }
    changed.push(origin.slice(position - base))
    const next = changed.join('')
    this.size += next.length - origin.length
    this.blocks.splice(left, right - left, ...pieces(next))
  }
  analyze(): Analysis {
    this.scanned = 0
    let ctx: Context = { previous: '', body: false, front: frontMatter(this.blocks), fence: '' }
    const headings: Heading[] = []
    let n = 0,
      total = 0,
      done = 0,
      words = 0,
      characters = 0,
      paragraphs = 0,
      lines = 0,
      truncated = false
    for (const b of this.blocks) {
      const left = outlineLimit - headings.length
      let value = b.value
      if (
        !value ||
        !compatible(ctx, value.input) ||
        value.headings.length > left ||
        (value.truncated && left > value.limit)
      ) {
        value = b.value = scan(b.raw, ctx, left)
        this.scanned += b.raw.length
      }
      for (const h of value.headings)
        headings.push({ label: h.label, level: h.level, pos: n + h.pos, line: lines + h.line })
      words += value.words
      total += value.total
      done += value.done
      characters += value.characters
      paragraphs += value.paragraphs
      truncated ||= value.truncated
      lines += value.lines
      n += b.raw.length
      ctx = value.output
    }
    return {
      headings,
      words,
      characters,
      paragraphs,
      minutes: Math.ceil(words / 350),
      done,
      total,
      truncated,
    }
  }
}
export function analyze(text: string) {
  return new Manuscript(text).analyze()
}

export interface Request {
  id: string
  version: number
  text?: string
  base?: number
  edits?: Edit[]
}
interface HeadingDelta {
  prefix: number
  remove: number
  chars: number
  lines: number
}
// Much of an outline remains unchanged when a paragraph is edited. Send
// the changed window, and just the shift to apply to the remaining suffix.
export function outlineDelta(prev: Heading[], next: Heading[]) {
  const shared = Math.min(prev.length, next.length)
  let prefix = 0,
    suffix = 0
  const match = (a: Heading, b: Heading, chars: number, lines: number) =>
    a.level === b.level && a.label === b.label && a.pos + chars === b.pos && a.line + lines === b.line
  while (prefix < shared && match(prev[prefix], next[prefix], 0, 0)) prefix++
  const chars = shared ? next[next.length - 1].pos - prev[prev.length - 1].pos : 0
  const lines = shared ? next[next.length - 1].line - prev[prev.length - 1].line : 0
  while (
    suffix < shared - prefix &&
    match(prev[prev.length - suffix - 1], next[next.length - suffix - 1], chars, lines)
  )
    suffix++
  return {
    prefix,
    remove: prev.length - prefix - suffix,
    chars,
    lines,
    insert: next.slice(prefix, next.length - suffix),
  }
}
export type Response =
  | { id: string; version: number; stats: Analysis; delta?: HeadingDelta }
  | { id: string; version: number; reset: true }

export function processor() {
  let manuscript: Manuscript | undefined
  let id = '',
    version = -1
  let previous: Heading[] = []
  return (request: Request): Response => {
    if (request.text !== undefined) manuscript = new Manuscript(request.text)
    else if (!manuscript || request.id !== id || request.base !== version || !request.edits) {
      return { id: request.id, version: request.version, reset: true }
    } else {
      try {
        manuscript.apply(request.edits)
      } catch {
        manuscript = undefined
        return { id: request.id, version: request.version, reset: true }
      }
    }
    id = request.id
    version = request.version
    const stats = manuscript.analyze()
    const before = previous
    previous = stats.headings
    if (request.edits && before.length > 50) {
      const { insert, ...delta } = outlineDelta(before, stats.headings)
      return { id, version, stats: { ...stats, headings: insert }, delta }
    }
    return { id, version, stats }
  }
}

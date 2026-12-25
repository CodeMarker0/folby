import { parser, GFM } from '@lezer/markdown'
import type { SyntaxNode } from '@lezer/common'
import { extras, namedAnchor, withoutAnchors } from '../markdown-syntax'
import { isDiagramLanguage, limits } from '../diagrams/limits'

const syntax = parser.configure([GFM, extras])
const maxEntries = 5000
export type Problem =
  | 'empty'
  | 'unresolved'
  | 'unsupported'
  | 'missing'
  | 'alt'
  | 'offline'
  | 'unclosed'
  | 'diagram'
  | 'anchor'
  | 'section'
  | 'heading'
  | 'relative'
  | 'oversize'
  | 'outside'
  | 'truncated'
type Priority = 'error' | 'notice' | 'tip'
type Kind = 'image' | 'document'
interface Position {
  from: number
  to: number
  line: number
}
export interface Link extends Position {
  kind: Kind
  src: string
  urlFrom: number
  urlTo: number
}
export interface Issue extends Position {
  code: Problem
  priority: Priority
  detail: string
  link?: Link
}
export interface Diagram extends Position {
  source: string
}
export interface Inventory {
  images: number
  links: number
  external: number
  data: number
  diagrams: number
  refs: Link[]
  charts: Diagram[]
  issues: Issue[]
  incomplete: boolean
}

function clean(s: string) {
  return s.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
}
const docName = /\.(?:md|mdown|markdown|mkdn?|mdx|txt)(?:#.*)?$/i
function address(value: string) {
  return value.startsWith('<') && value.endsWith('>') ? value.slice(1, -1) : value
}
function title(value: string) {
  return clean(
    withoutAnchors(value.slice(0, 1000))
      .replace(/<\/?u>/g, '')
      .replace(/^ {0,3}#{1,6}\s+/, '')
      .replace(/\n[\s=-]+$/, '')
      .replace(/\s+#+\s*$/, '')
      .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*~\x60=]/g, ''),
  )
}
function slug(label: string) {
  return (
    label
      .replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-') || 'section'
  )
}
function safeDisplay(s: string) {
  return s.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 180)
}
function frontMatter(text: string) {
  const top = text.slice(0, 65536)
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(top)
  return match && /^[^\s:#][^:\r\n]*:(?:\s|$)/m.test(match[1]) ? match[0].length : 0
}

// Off the input thread. Use source spans rather than replacing URL substrings.
// A shared reference definition is edited at most once. Unreferenced labels,
// examples in code, inline math, metadata and literal text stay intact.
export function scan(text: string): Inventory {
  const out: Inventory = {
    images: 0,
    links: 0,
    external: 0,
    data: 0,
    diagrams: 0,
    refs: [],
    charts: [],
    issues: [],
    incomplete: false,
  }
  const start = frontMatter(text)
  const tree = syntax.parse(text.slice(start))
  const definitions = new Map<string, SyntaxNode>()
  const headings = new Set<string>()
  const captions = new Map<string, number>()
  const anchors: { pos: Position; src: string }[] = []
  const read = (node: SyntaxNode, limit = 4097) =>
    text.slice(node.from + start, Math.min(node.to + start, node.from + start + limit))
  let cursor = 0,
    line = 1
  function position(node: SyntaxNode): Position {
    const from = node.from + start
    while (cursor < from) {
      if (text.charCodeAt(cursor) === 10) line++
      cursor++
    }
    return { from, to: node.to + start, line }
  }
  function note(pos: Position, code: Problem, priority: Priority, detail = '', link?: Link) {
    if (out.issues.length >= maxEntries) {
      out.incomplete = true
      return
    }
    out.issues.push({ ...pos, code, priority, detail: safeDisplay(detail), link })
  }
  tree.iterate({
    enter(ref) {
      if (ref.name === 'LinkReference') {
        const label = ref.node.getChild('LinkLabel'),
          url = ref.node.getChild('URL')
        if (label && url) {
          const key = clean(read(label).slice(1, -1))
          if (definitions.size >= maxEntries) out.incomplete = true
          else if (!definitions.has(key)) definitions.set(key, url)
        }
        return false
      }
    },
  })
  let lastLevel = 0
  let count = 0
  tree.iterate({
    enter(ref) {
      const name = ref.name
      if (name === 'Document') return
      if (out.incomplete || name === 'LinkReference') return false
      if (name === 'NamedAnchor') {
        const id = namedAnchor(read(ref.node))?.[2]
        if (id) headings.add(clean(id))
        return false
      }
      if (/^ATXHeading|^SetextHeading/.test(name)) {
        const node = ref.node
        const at = position(node)
        const label = title(read(node, 1100))
        const level = Number(name.at(-1))
        const id = slug(label)
        const seen = captions.get(id) ?? 0
        if (seen > 0) note(at, 'heading', 'tip', label)
        captions.set(id, seen + 1)
        headings.add(label)
        headings.add(id)
        headings.add('h-' + id)
        if (seen) {
          headings.add(id + '-' + seen)
          headings.add('h-' + id + '-' + seen)
        }
        if (lastLevel && level > lastLevel + 1) note(at, 'section', 'tip', label)
        lastLevel = level
        return
      }
      if (name === 'FencedCode') {
        const node = ref.node
        const info = node.getChild('CodeInfo')
        const end = node.lastChild
        if (!end || end.name !== 'CodeMark' || end.from === node.firstChild?.from)
          note(position(node), 'unclosed', 'error', info ? read(info) : '')
        else if (info && isDiagramLanguage(read(info))) {
          const at = position(node)
          out.diagrams++
          if (out.charts.length >= 48 || end.from - info.to > limits.maxSourceLength + 2)
            note(at, 'oversize', 'notice', 'Mermaid')
          else
            out.charts.push({
              ...at,
              source: node
                .getChildren('CodeText')
                .map((n) => read(n, limits.maxSourceLength + 2))
                .join('\n'),
            })
        }
        return false
      }
      if (name !== 'Link' && name !== 'Image') return
      const node = ref.node
      if (++count > maxEntries) {
        out.incomplete = true
        return false
      }
      const [open, close] = node.getChildren('LinkMark')
      if (!open || !close) return false
      const image = name === 'Image'
      const at = position(node)
      const label = text.slice(open.to + start, Math.min(close.from + start, open.to + start + 1000))
      let url = node.getChild('URL')
      if (!url) {
        const alias = node.getChild('LinkLabel')
        const key = clean(alias && alias.to - alias.from > 2 ? read(alias).slice(1, -1) : label)
        url = definitions.get(key) ?? null
        if (!url) {
          const literal = text.slice(start + close.to, start + close.to + 2)
          if (literal === '()' || literal.startsWith('(')) note(at, 'empty', 'error', label)
          else if (image || alias) note(at, 'unresolved', 'error', key)
          return
        }
      }
      const kind = image ? 'image' : 'document'
      if (image) {
        out.images++
        if (!label.trim()) note(at, 'alt', 'tip')
      } else out.links++
      const raw = read(url, 4099)
      if (/^<?data:image\//i.test(raw)) {
        if (image) out.data++
        return false
      }
      const src = address(raw)
      if (!src) {
        note(at, 'empty', 'error', label)
        return
      }
      if (src.length > 4096) {
        note(at, 'oversize', 'error', label)
        return
      }
      if (/^https?:\/\//i.test(src)) {
        if (image) {
          out.external++
          note(at, 'offline', 'notice', src.split(/[?#]/)[0])
        }
        return
      }
      if (!image && src.startsWith('#')) {
        if (src !== '#') anchors.push({ pos: at, src })
        return
      }
      if (!image && /^mailto:/i.test(src)) return
      if (/^(?:[\\/]|[a-z][a-z0-9+.-]*:)/i.test(src) || (!image && !docName.test(src))) {
        note(at, 'unsupported', 'notice', src.split(/[?#]/)[0])
        return
      }
      const link: Link = { ...at, kind, src, urlFrom: url.from + start, urlTo: url.to + start }
      if (image && /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(src)) note(at, 'outside', 'notice', src, link)
      out.refs.push(link)
    },
  })
  for (const { pos, src } of anchors) {
    let key = ''
    try {
      key = clean(decodeURIComponent(src.slice(1)))
    } catch {}
    if (!key || !headings.has(key)) note(pos, 'anchor', 'error', src)
  }
  if (out.incomplete)
    out.issues.push({ from: 0, to: 0, line: 1, code: 'truncated', priority: 'error', detail: '' })
  return out
}

export type CheckedAsset = { ok: boolean; extension?: string }
interface Asset {
  src: string
  name: string
}
export function collectAssets(refs: Link[], verified: Map<string, CheckedAsset>) {
  const assets: Asset[] = []
  const bySource = new Map<string, Asset>()
  for (const link of refs) {
    if (link.kind !== 'image' || bySource.has(link.src)) continue
    const result = verified.get(link.src)
    if (
      !result?.ok ||
      !result.extension ||
      !/^(?:png|jpg|jpeg|gif|webp|bmp|avif)$/.test(result.extension)
    )
      continue
    const name = 'image-' + String(assets.length + 1).padStart(3, '0') + '.' + result.extension
    const asset = { src: link.src, name }
    assets.push(asset)
    bySource.set(link.src, asset)
  }
  return assets
}
export function portableText(text: string, refs: Link[], assets: Asset[]) {
  const files = new Map(assets.map((a) => [a.src, a.name]))
  const edits = new Map<number, { end: number; replacement: string }>()
  for (const { kind, src, urlFrom, urlTo } of refs) {
    const filename = files.get(src)
    if (kind !== 'image' || !filename || edits.has(urlFrom)) continue
    const before = text.slice(urlFrom, urlTo)
    if (address(before) !== src || !/^image-\d+\.[a-z0-9]+$/.test(filename)) throw Error('STALE')
    const target = 'assets/' + filename
    edits.set(urlFrom, { end: urlTo, replacement: before.startsWith('<') ? '<' + target + '>' : target })
  }
  const segments: string[] = []
  let pos = 0
  for (const [from, { end, replacement }] of [...edits].sort(([a], [b]) => a - b)) {
    if (from < pos || end > text.length) throw Error('STALE')
    segments.push(text.slice(pos, from), replacement)
    pos = end
  }
  segments.push(text.slice(pos))
  return segments.join('')
}

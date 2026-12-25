import type { MarkdownConfig } from '@lezer/markdown'

const highlight = { resolve: 'Highlight', mark: 'HighlightMark' }
const underline = { resolve: 'Underline', mark: 'UnderlineMark' }

// A single, empty HTML anchor is a bookmark. Never accept other attributes or markup.
const bookmark =
  /^<a[ \t]+(?:id|name)[ \t]*=[ \t]*(["']?)([\p{L}\p{N}\p{M}_.:-]{1,256})\1[ \t]*>[ \t]*<\/a[ \t]*>/iu
export function namedAnchor(source: string) {
  return bookmark.exec(source)
}
export function withoutAnchors(text: string) {
  return text.includes('<') ? text.replace(new RegExp(bookmark.source.slice(1), 'giu'), '') : text
}

// Parsing these as Markdown nodes keeps them out of escaped text, URLs and
// code spans, and lets the incremental parser reuse them across keystrokes.
export const extras: MarkdownConfig = {
  defineNodes: [
    'Highlight',
    'HighlightMark',
    'Underline',
    'UnderlineMark',
    'InlineMath',
    'NamedAnchor',
    { name: 'DisplayMath', block: true },
  ],
  parseInline: [
    {
      name: 'NamedAnchor',
      before: 'HTMLTag',
      parse(cx, next, pos) {
        if (next !== 60 || (cx.char(pos + 1) | 32) !== 97) return -1
        const match = namedAnchor(cx.slice(pos, Math.min(cx.end, pos + 640)))
        return match ? cx.addElement(cx.elt('NamedAnchor', pos, pos + match[0].length)) : -1
      },
    },
    {
      name: 'Highlight',
      parse(cx, next, pos) {
        if (next !== 61 || cx.char(pos + 1) !== 61) return -1
        return cx.addDelimiter(
          highlight,
          pos,
          pos + 2,
          pos + 2 < cx.end && !/\s/.test(cx.slice(pos + 2, pos + 3)),
          pos > cx.offset && !/\s/.test(cx.slice(pos - 1, pos)),
        )
      },
    },
    {
      name: 'Underline',
      before: 'HTMLTag',
      parse(cx, next, pos) {
        if (next !== 60) return -1
        if (cx.slice(pos, pos + 3) === '<u>')
          return cx.addDelimiter(underline, pos, pos + 3, true, false)
        if (cx.slice(pos, pos + 4) === '</u>')
          return cx.addDelimiter(underline, pos, pos + 4, false, true)
        return -1
      },
    },
    {
      name: 'InlineMath',
      parse(cx, next, pos) {
        if (next !== 36 || cx.char(pos - 1) === 36 || /[\s$]/.test(cx.slice(pos + 1, pos + 2))) return -1
        if (/^\$\d+(?:[.,]\d+)?[,，、。!！?？:：;；](?:\s|$)/.test(cx.slice(pos, pos + 48))) return -1
        for (let i = pos + 1; i < Math.min(cx.end, pos + 8192); i++) {
          const ch = cx.char(i)
          if (ch === 10) break
          if (ch === 92) {
            i++
            continue
          }
          if (ch !== 36) continue
          if (/\s/.test(cx.slice(i - 1, i)) || /[\d$]/.test(cx.slice(i + 1, i + 2))) break
          return cx.addElement(cx.elt('InlineMath', pos, i + 1))
        }
        return -1
      },
    },
  ],
  parseBlock: [
    {
      name: 'DisplayMath',
      parse(cx, line) {
        if (
          line.next !== 36 ||
          cx.parentType().name !== 'Document' ||
          !line.text.startsWith('$$', line.pos)
        )
          return false
        const start = cx.lineStart + line.pos
        let closed = line.text
          .slice(line.pos + 2)
          .trimEnd()
          .endsWith('$$')
        while (cx.nextLine() && !closed) closed = line.text.trimEnd().endsWith('$$')
        cx.addElement(cx.elt('DisplayMath', start, cx.prevLineEnd()))
        return true
      },
      endLeaf(cx, line) {
        return (
          line.next === 36 && cx.parentType().name === 'Document' && line.text.startsWith('$$', line.pos)
        )
      },
    },
  ],
}

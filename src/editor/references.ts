import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { parser } from '@lezer/markdown'
import { structure } from './manuscript'

type Definitions = {
  links: Map<string, string>
  notes: Map<string, { pos: number; text: string }>
}

// Manuscript references come from the document-wide index. Scrolling
// changes the syntax tree but must not invalidate measured table heights.
export function referenceContext(state: EditorState) {
  return state.field(structure, false) ? state.doc : syntaxTree(state)
}

const cache = new WeakMap<ReturnType<typeof referenceContext>, Definitions>()

export function labelKey(label: string) {
  return label.replace(/\s+/g, ' ').trim().toLowerCase()
}

// Index only when a visible reference needs resolution. Looking through
// Markdown nodes avoids treating code examples as real definitions.
export function references(state: EditorState, metadataEnd: number) {
  const context = referenceContext(state)
  const existing = cache.get(context)
  if (existing) return existing
  const index: Definitions = { links: new Map(), notes: new Map() }
  const manuscript = state.field(structure, false)
  if (manuscript) {
    // Footnotes and reference definitions often live at the document end,
    // outside the current rendering window. Parse just the indexed lines.
    for (const number of manuscript.definitions) {
      const row = state.doc.line(number)
      if (row.from < metadataEnd) continue
      const note = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)/.exec(row.text)
      if (note) {
        if (!index.notes.has(note[1])) index.notes.set(note[1], { pos: row.from, text: note[2] })
        continue
      }
      const source =
        /:\s*$/.test(row.text) && number < state.doc.lines
          ? row.text + '\n' + state.doc.line(number + 1).text
          : row.text
      const node = parser.parse(source).topNode.getChild('LinkReference')
      const label = node?.getChild('LinkLabel'),
        url = node?.getChild('URL')
      if (label && url) {
        const key = labelKey(source.slice(label.from + 1, label.to - 1))
        if (!index.links.has(key)) index.links.set(key, source.slice(url.from, url.to))
      }
    }
    cache.set(context, index)
    return index
  }
  syntaxTree(state).iterate({
    enter(ref) {
      if (ref.name === 'Document') return
      if (ref.from < metadataEnd || (ref.name !== 'LinkReference' && ref.name !== 'Paragraph'))
        return false
      if (state.sliceDoc(ref.from, ref.from + 2) === '[^') {
        const note = /^\[\^([^\]\s]+)\]:[ \t]*(.*)/.exec(
          state.sliceDoc(ref.from, Math.min(ref.to, ref.from + 1024)),
        )
        if (note && !index.notes.has(note[1])) index.notes.set(note[1], { pos: ref.from, text: note[2] })
      } else if (ref.name === 'LinkReference') {
        const label = ref.node.getChild('LinkLabel')
        const url = ref.node.getChild('URL')
        if (label && url) {
          const key = labelKey(state.sliceDoc(label.from + 1, label.to - 1))
          if (!index.links.has(key)) index.links.set(key, state.sliceDoc(url.from, url.to))
        }
      }
      return false
    },
  })
  cache.set(context, index)
  return index
}

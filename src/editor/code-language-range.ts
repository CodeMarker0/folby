import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { languageToken } from '../code-languages'

export interface LanguageRange {
  from: number
  to: number
  token: string
  end: number
  extra: boolean
  closed: boolean
  topLevel: boolean
}

// Attribute-only info strings have no language. Preserve those attributes
// when inserting the first language or clearing a previous identifier.
export function languageName(info: string) {
  if (/^(?:\{|\[|[\w-]+=)/.test(info)) return ''
  return /^\S*/.exec(info)![0]
}

// Resolve the opening marker in the authoritative Markdown tree. A code
// example inside a longer fence may look exactly like another opener.
export function languageRange(state: EditorState, marker: number): LanguageRange | undefined {
  const start = syntaxTree(state).resolve(marker, 1)
  const node = start.parent
  if (
    start.name !== 'CodeMark' ||
    start.from !== marker ||
    node?.name !== 'FencedCode' ||
    node.from !== marker
  )
    return
  const row = state.doc.lineAt(marker)
  const info = node.getChild('CodeInfo')
  const from = info?.from ?? row.to
  const text = info ? state.sliceDoc(from, info.to) : ''
  const token = languageName(text)
  return {
    from,
    to: from + token.length,
    token,
    end: node.to,
    extra: text.length > token.length,
    closed: node.lastChild?.name === 'CodeMark' && node.lastChild.from > row.to,
    topLevel: node.parent?.name === 'Document',
  }
}

export function languageAtCursor(state: EditorState) {
  const { head } = state.selection.main
  const side = state.doc.lineAt(head).from === head ? 1 : -1
  let node: SyntaxNode | null = syntaxTree(state).resolve(head, side)
  while (node && node.name !== 'FencedCode') node = node.parent
  return node ? languageRange(state, node.from) : undefined
}

export function typedLanguage(state: EditorState) {
  const { head, empty } = state.selection.main
  if (!empty || state.readOnly || state.selection.ranges.length !== 1) return
  const line = state.doc.lineAt(head)
  if (head - line.from < 4 || head - line.from > 256) return
  const prefix = state.sliceDoc(line.from, head)
  const match = /(?:\x60{3,}|~{3,})[ \t]*([\w.+#-]{1,32})$/.exec(prefix)
  if (!match) return
  const range = languageRange(state, line.from + match.index)
  if (range && range.to === head && range.token === match[1]) return range
}

export function changeLanguage(range: LanguageRange, id: string) {
  if (id && !languageToken.test(id)) return
  if (!id && !range.token) return
  // Markdown would otherwise promote a trailing title or line-number
  // directive to the language slot. "text" keeps those settings in place.
  const insert = !id && range.extra ? 'text' : id + (!range.token && range.extra ? ' ' : '')
  if (insert === range.token) return
  return { from: range.from, to: range.to, insert }
}

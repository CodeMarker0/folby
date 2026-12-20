import type { Heading } from './document'

/** Return the heading after this whole subtree. */
export function sectionEnd(headings: Heading[], index: number) {
  let end = index + 1
  while (end < headings.length && headings[end].level > headings[index].level) end++
  return end
}

export function sibling(headings: Heading[], index: number, direction: -1 | 1) {
  const h = headings[index]
  if (!h) return -1
  let i = direction === 1 ? sectionEnd(headings, index) : index - 1
  if (direction === -1) while (i > 0 && headings[i].level > h.level) i--
  return headings[i]?.level === h.level ? i : -1
}

// A sibling swap never crosses a parent, splits a subtree, or changes the
// number of trailing newlines. One CodeMirror transaction also means one undo.
export function moveSection(text: string, headings: Heading[], index: number, direction: -1 | 1) {
  const other = sibling(headings, index, direction)
  if (other === -1) return
  const a = Math.min(index, other),
    b = Math.max(index, other)
  const from = headings[a].pos,
    split = headings[b].pos
  const to = headings[sectionEnd(headings, b)]?.pos ?? text.length
  const left = text.slice(from, split),
    right = text.slice(split, to)
  const separator = left.match(/\n+$/)?.[0] || '\n'
  const trailing = right.match(/\n+$/)?.[0] || ''
  const main = right.slice(0, right.length - trailing.length)
  const insert = main + separator + left.slice(0, -separator.length) + trailing
  const anchor = direction === -1 ? from : from + main.length + separator.length
  return {
    changes: { from, to, insert },
    selection: { anchor },
    scrollIntoView: true,
    userEvent: 'move.section',
  }
}

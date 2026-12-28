import type { EditorState, Text } from '@codemirror/state'

const metadataLengths = new WeakMap<Text, number>()

export function metadataEnd(state: Pick<EditorState, 'doc'>) {
  const doc = state.doc
  const cached = metadataLengths.get(doc)
  if (cached !== undefined) return cached
  let end = 0
  if (doc.sliceString(0, 3) === '---') {
    const front = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?=\n|$)/.exec(doc.sliceString(0, 65536))
    if (front && /^[^\s:#][^:\n]*:(?:\s|$)/m.test(front[1])) end = front[0].length
  }
  metadataLengths.set(doc, end)
  return end
}

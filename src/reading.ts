import { EditorView } from '@codemirror/view'
import type { Tab } from './session'
import type { ReadingPoint } from './document'
import { undoDepth, redoDepth } from '@codemirror/commands'

export function rememberPoint(view: EditorView): ReadingPoint {
  const { anchor, head } = view.state.selection.main
  const y = Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top)
  const top = view.lineBlockAtHeight(y)
  return {
    anchor,
    head,
    top: top.from,
    offset: Math.max(0, Math.round(y - top.top)),
    atStart: view.scrollDOM.scrollTop < 2,
  }
}

// Retain a source anchor independently of the caret. The user may have
// scrolled several screens away to reread an earlier passage.
export function resumePoint(view: EditorView, point: ReadingPoint) {
  const limit = (value: number) => Math.max(0, Math.min(view.state.doc.length, value))
  const top = limit(point.top),
    start = point.atStart
  view.dispatch({
    selection: { anchor: limit(point.anchor), head: limit(point.head) },
    effects: EditorView.scrollIntoView(start ? 0 : top, { y: 'start', yMargin: 0 }),
  })
  const doc = view.state.doc
  view.requestMeasure({
    read(current) {
      if (current.state.doc !== doc) return
      if (start) return 0
      const block = current.lineBlockAt(top)
      return (
        block.top + current.documentPadding.top + Math.max(0, Math.min(point.offset, block.height - 1))
      )
    },
    write(y, current) {
      if (y !== undefined && current.state.doc === doc) current.scrollDOM.scrollTop = y
    },
  })
}

// Keep hot editor states and undo/redo histories. Cold, unmodified previews
// can rebuild their syntax trees from retained original text, without ever
// dropping a user's only copy or rereading possibly changed files.
export function releasePreviews(tabs: Tab[], budget = 12 * 1024 * 1024) {
  const cold = tabs.filter((t) => t.snap).sort((a, b) => (b.used ?? 0) - (a.used ?? 0))
  let used = 0
  for (const tab of cold) {
    const state = tab.snap!.state
    if (
      tab.revision ||
      tab.recovered ||
      tab.external ||
      tab.fromHistory ||
      tab.saving ||
      tab.busy ||
      !tab.point ||
      tab.text !== tab.saved ||
      undoDepth(state) ||
      redoDepth(state)
    )
      continue
    // A proxy for relative working-set size, not a precise memory counter.
    used += state.doc.length * 2 + state.doc.lines * 112
    if (used > budget) tab.snap = undefined
  }
}

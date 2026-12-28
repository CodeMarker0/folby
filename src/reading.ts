import { EditorView } from '@codemirror/view'
import type { Tab } from './session'
import { releaseRendering } from './editor'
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
    // A previous session may have stored zero before properties gained a body caret.
    selection:
      point.anchor || point.head ? { anchor: limit(point.anchor), head: limit(point.head) } : undefined,
    // Scrolling line zero to the viewport edge would hide the document's top padding.
    effects: start ? undefined : EditorView.scrollIntoView(top, { y: 'start', yMargin: 0 }),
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

// Keep at most five warm background views. Charge every tab, including edited ones.
// Preserve the most recent view for rapid back-and-forth between two large files.
export function releasePreviews(tabs: Tab[], budget = 12 * 1024 * 1024) {
  const cold = tabs.filter((t) => t.snap).sort((a, b) => (b.used ?? 0) - (a.used ?? 0))
  for (const [index, tab] of cold.entries()) {
    const snapshot = tab.snap!
    const { state } = snapshot
    const cost = state.doc.length * 2 + state.doc.lines * 112
    if (budget > 0 && index < 5 && (index === 0 || cost <= budget)) {
      budget -= cost
      continue
    }
    if (
      !tab.revision &&
      !tab.recovered &&
      !tab.external &&
      !tab.fromHistory &&
      !tab.saving &&
      !tab.busy &&
      tab.point &&
      tab.text === tab.saved &&
      !snapshot.search &&
      !undoDepth(state) &&
      !redoDepth(state)
    ) {
      tab.snap = undefined
    } else {
      releaseRendering(snapshot)
    }
  }
}

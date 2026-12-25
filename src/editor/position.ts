import { EditorView } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { syntaxTree } from '@codemirror/language'
import { blockDecorations } from './decorations'
import { TableWidget } from './table'
import { editorOptions } from './types'

type Anchor = { pos: number; top: number }

// A live table is a single CodeMirror block, but the user reads individual
// rows. The second Markdown line is the separator, not a visible row.
function renderedRow(view: EditorView, pos: number) {
  let row: HTMLTableRowElement | undefined
  view.state.field(blockDecorations, false)?.between(pos, pos, (_, __, value) => {
    const widget = value.spec.widget
    if (!(widget instanceof TableWidget)) return
    const { doc } = view.state
    const line = doc.lineAt(pos).number - doc.lineAt(widget.from).number
    const table = view.contentDOM.querySelector<HTMLTableElement>(
      '[data-qy-table="' + widget.from + '"] table',
    )
    row = table?.rows[Math.max(0, line - 1)]
  })
  return row
}

export const alignTableRow = EditorView.scrollHandler.of((view, range, options) => {
  if (options.y !== 'start') return false
  const row = renderedRow(view, range.head)
  if (!row) return false
  const scroller = view.scrollDOM
  scroller.scrollTop +=
    row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - options.yMargin
  return true
})

// Replacing off-screen source with wrapped tables can change the block
// heights after the first scroll. Hold the destination only during layout.
export function settleJump(view: EditorView, pos: number, margin: number) {
  const { doc } = view.state
  const cancel = new AbortController()
  let count = 0,
    stable = 0
  for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown'])
    view.dom.addEventListener(event, () => cancel.abort(), {
      signal: cancel.signal,
      capture: true,
      passive: true,
    })
  const measure = () => {
    if (
      cancel.signal.aborted ||
      !view.dom.isConnected ||
      view.state.doc !== doc ||
      view.state.selection.main.head !== pos ||
      ++count > 10
    ) {
      cancel.abort()
      return
    }
    const box = view.scrollDOM.getBoundingClientRect()
    const target = renderedRow(view, pos)?.getBoundingClientRect() ?? view.coordsAtPos(pos)
    if (!target || target.top < box.top || target.top > box.top + margin + 36) {
      stable = 0
      view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: margin }) })
    } else if (++stable >= 3) {
      cancel.abort()
      return
    }
    requestAnimationFrame(measure)
  }
  requestAnimationFrame(measure)
}

function tableAnchor(view: EditorView, box: DOMRect): Anchor | undefined {
  const x = box.left + box.width / 2,
    y = box.top + box.height / 2
  const row = view.root.elementFromPoint(x, y)?.closest('tr')
  const root = row?.closest<HTMLElement>('[data-qy-table]')
  const { doc } = view.state
  if (row && root && view.contentDOM.contains(root)) {
    const start = doc.lineAt(Number(root.dataset.qyTable)).number
    const line = start + (row.rowIndex ? row.rowIndex + 1 : 0)
    if (line <= doc.lines)
      return { pos: doc.line(line).from, top: row.getBoundingClientRect().top - box.top }
  }
  if (!view.state.facet(editorOptions).source) return
  const pos = view.posAtCoords({ x, y })
  if (pos == null) return
  let node: SyntaxNode | null = syntaxTree(view.state).resolve(pos, 1)
  while (node && node.name !== 'Table') node = node.parent
  if (!node) return
  const start = doc.lineAt(pos).from
  const rect = view.coordsAtPos(start)
  if (rect) return { pos: start, top: rect.top - box.top }
}

// Retain a source position rather than pixels from a paragraph's start.
// Reuse it only while it still occupies the same row in the viewport.
export class ReadingPosition {
  private anchor?: Anchor
  reset() {
    this.anchor = undefined
  }

  capture(view: EditorView, cell?: { anchor: number; head?: number }) {
    const scroller = view.scrollDOM
    const box = scroller.getBoundingClientRect()
    const head = cell?.head ?? cell?.anchor ?? view.state.selection.main.head
    const field = cell ? view.root.activeElement : undefined
    const caret =
      field?.getBoundingClientRect() ??
      renderedRow(view, head)?.getBoundingClientRect() ??
      view.coordsAtPos(head)
    if (scroller.scrollTop < 2 && !cell) return view.scrollSnapshot()
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2 && !cell)
      return EditorView.scrollIntoView(view.state.doc.length, {
        y: 'end',
        yMargin: view.documentPadding.bottom,
      })
    if (caret && caret.top >= box.top && caret.bottom <= box.bottom) {
      this.reset()
      return EditorView.scrollIntoView(head, { y: 'start', yMargin: caret.top - box.top })
    }
    let anchor = this.anchor
    const offset =
      anchor &&
      anchor.pos <= view.state.doc.length &&
      (renderedRow(view, anchor.pos)?.getBoundingClientRect() ?? view.coordsAtPos(anchor.pos))
    if (!anchor || !offset || Math.abs(offset.top - box.top - anchor.top) > 2) {
      anchor = tableAnchor(view, box)
      if (!anchor) {
        const pos = view.posAtCoords({
          x: box.left + box.width / 3,
          y: box.top + Math.min(36, box.height / 4),
        })
        if (pos == null) return view.scrollSnapshot()
        const rect = view.coordsAtPos(pos)
        if (!rect) return view.scrollSnapshot()
        anchor = { pos, top: rect.top - box.top }
      }
      this.anchor = anchor
    }
    return EditorView.scrollIntoView(anchor.pos, { y: 'start', yMargin: anchor.top })
  }
}

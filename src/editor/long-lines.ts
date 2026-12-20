import { StateField, findClusterBreak, type Line, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'

// CodeMirror approximates wrapped lines over 20k characters with gaps
// sized using a Latin alphabet sample. In wide CJK text a jump may place
// the caret thousands of pixels outside the visible paragraph. Scrolling
// it back mid-composition can remove the DOM text node owned by the IME.
// Zero-height widgets give the browser bounded layout runs without adding
// any characters, changing logical line numbers or rewriting clipboard text.
const threshold = 20_000
const interval = 8_192
const split = Decoration.widget({
  block: true,
  side: 1,
  widget: new (class extends WidgetType {
    get estimatedHeight() {
      return 0
    }
    toDOM() {
      const divider = document.createElement('div')
      divider.style.height = '0'
      divider.setAttribute('aria-hidden', 'true')
      return divider
    }
  })(),
})

function appendLine(result: Range<Decoration>[], from: number, text: string, caret: number) {
  let at = interval
  while (at < text.length - 1024) {
    // Keep the composing text node away from a block boundary. The first
    // text tile after a block can otherwise have no reusable parent line.
    if (Math.abs(from + at - caret) < 1_536) at += 3_072
    if (at >= text.length - 1024) break
    // Prefer a nearby sentence or word break, and keep emoji intact.
    const nearby = text.slice(at - 100, at).match(/[\s。，、；！？,.!?][^\s。，、；！？,.!?]*$/u)
    if (nearby) at -= nearby[0].length - 1
    at = findClusterBreak(text, findClusterBreak(text, at, false))
    if (at >= text.length) break
    result.push(split.range(from + at))
    at += interval
  }
}

function needsLayout(layout: DecorationSet, row: Line) {
  let last = row.from
  let stale = false
  layout.between(row.from, row.to, (pos) => {
    if (row.length < threshold || pos - last < 1024 || pos - last > 16_384) stale = true
    last = pos
  })
  return stale || (row.length >= threshold && (row.to - last < 1024 || row.to - last > 16_384))
}

export const longLines = StateField.define<DecorationSet>({
  create({ doc, selection }) {
    if (doc.length < threshold) return Decoration.none
    const marks: Range<Decoration>[] = []
    let from = 0
    for (const value of doc.iterLines()) {
      if (value.length >= threshold) appendLine(marks, from, value, selection.main.from)
      from += value.length + 1
    }
    return Decoration.set(marks)
  },
  update(layout, tr) {
    if (!tr.docChanged && (!tr.selection || !layout.size)) return layout
    const doc = tr.newDoc
    if (doc.length < threshold) return Decoration.none
    let next = layout.map(tr.changes)
    const caret = tr.newSelection.main.from
    const rebuild = (row: Line) => {
      const add: Range<Decoration>[] = []
      if (row.length >= threshold) appendLine(add, row.from, row.text, caret)
      next = next.update({
        filterFrom: row.from,
        filterTo: row.to,
        filter: () => false,
        add,
      })
    }
    let visited = 0
    tr.changes.iterChangedRanges((_a, _b, from, to) => {
      const last = doc.lineAt(to).number
      for (let i = Math.max(visited + 1, doc.lineAt(from).number); i <= last; i++) {
        const row = doc.line(i)
        if (row.length < threshold && !next.size) continue
        if (needsLayout(next, row)) rebuild(row)
      }
      visited = last
    })
    if (next.size) {
      const row = doc.lineAt(caret)
      let near = false
      next.between(Math.max(row.from, caret - 1024), Math.min(row.to, caret + 1024), () => {
        near = true
      })
      if (near) rebuild(row)
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

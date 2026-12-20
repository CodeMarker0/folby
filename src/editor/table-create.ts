import { invertedEffects, isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { Prec, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { isPreedit } from '../keyboard'
import { imeActive } from './composition'
import { blockDecorations } from './decorations'
import { cellEdit, escapeCell, focusTableCell, parseRow, tableFocus, TableWidget } from './table'
import { editorOptions } from './types'

function createFromHeader(view: EditorView) {
  const { state } = view
  const { head, empty } = state.selection.main
  if (
    state.readOnly ||
    state.facet(editorOptions).source ||
    state.field(imeActive) ||
    view.compositionStarted ||
    !empty ||
    state.selection.ranges.length !== 1
  )
    return false
  const { doc } = state
  const line = doc.lineAt(head)
  if (head !== line.to || line.length > 100_000) return false
  const indent = /^( {0,3})\|/.exec(line.text)?.[1]
  if (indent === undefined) return false
  const header = line.text.trimEnd()
  if (!header.endsWith('|')) return false
  let slash = header.length - 2
  while (header[slash] === '\\') slash--
  if ((header.length - 2 - slash) % 2 !== 0) return false
  const cells = parseRow(header, 0)
  // Require two columns, not absolute-value notation, an empty run of pipes
  // or an alignment row. Match the insert-table command's column limit.
  if (
    cells.length < 2 ||
    cells.length > 100 ||
    !cells.some((cell) => cell.text && !/^:?-+:?$/.test(cell.text))
  )
    return false
  // A jump in a long manuscript can leave the idle parser's window behind.
  // Reparse this viewport on a private state with the same opening pipe.
  // Never dispatch the probe or change the original undo/selection state.
  const marker = line.from + indent.length
  let node = syntaxTree(state).resolve(marker, 1)
  if (node.name === 'Document' || !node.name) {
    const probe = state.update({ changes: { from: marker, to: marker + 1, insert: '|' } })
    node = syntaxTree(probe.state).resolve(marker, 1)
  }
  if (node.name !== 'Paragraph' || node.parent?.name !== 'Document') return false

  const before = line.number > 1 && doc.line(line.number - 1).text.trim() ? '\n' : ''
  // Leave both a GFM separator and a place to continue writing. Text on
  // the very next line would become another row, even without any pipes.
  let blanks = 0
  while (blanks < 2 && line.number + blanks < doc.lines && !doc.line(line.number + blanks + 1).length)
    blanks++
  const after = '\n'.repeat(2 - blanks)
  const separator = indent + '|' + ' --- |'.repeat(cells.length)
  const row = indent + '|' + '  |'.repeat(cells.length)
  const body = '\n' + separator + '\n' + row
  const start = line.from + before.length
  const from = start + indent.length
  const end = line.to + before.length + body.length
  const anchor = end + 2
  const tr = state.update({
    changes: [
      ...(before ? [{ from: line.from, insert: before }] : []),
      { from: head, insert: body + after },
    ],
    selection: { anchor },
    effects: tableFocus.of({ from, after: anchor, target: { row: 1, column: 0 } }),
    userEvent: 'input.table.create',
    annotations: isolateHistory.of('full'),
    scrollIntoView: true,
  })
  // The editor parser is authoritative, including its front matter,
  // context and size guards. Fall through to ordinary Enter if this exact
  // span would not become an editable table.
  let rendered = false
  tr.state.field(blockDecorations).between(start, end, (a, b, deco) => {
    if (a === start && b === end && deco.spec.widget instanceof TableWidget) rendered = true
  })
  if (!rendered) return false
  view.dispatch(tr)
  return true
}

export const createTableOnEnter = [
  EditorView.domEventHandlers({
    keydown(event, view) {
      if (
        event.key !== 'Enter' ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey ||
        isPreedit(event)
      )
        return false
      return createFromHeader(view)
    },
  }),
  invertedEffects.of((tr) => {
    if (tr.effects.includes(cellEdit)) return [cellEdit]
    return tr.effects.flatMap((effect) =>
      effect.is(tableFocus)
        ? [
            tableFocus.of({
              ...effect.value,
              target: effect.value.previous,
              previous: effect.value.target,
            }),
          ]
        : [],
    )
  }),
  // Let the editor publish its document delta before moving a redo caret.
  Prec.lowest(
    EditorView.updateListener.of(({ view, transactions }) => {
      for (const tr of transactions) {
        if (tr.effects.includes(cellEdit) && view.state.facet(editorOptions).source) {
          // In live mode the input owns the caret. After a source switch,
          // history must target the restored cell rather than old prose.
          let anchor = tr.newSelection.main.head
          tr.changes.iterChangedRanges((_a, _b, _c, to) => {
            anchor = to
          })
          view.dispatch({
            selection: { anchor },
            annotations: Transaction.addToHistory.of(false),
            scrollIntoView: true,
          })
          continue
        }
        for (const effect of tr.effects) {
          if (!effect.is(tableFocus)) continue
          const { from, after, target } = effect.value
          if (!target) {
            view.focus()
            continue
          }
          if (view.state.facet(editorOptions).source) {
            // The underlying editor caret may still be in a paragraph
            // preceding the widget. Map the restored cell into Markdown.
            const { doc } = view.state
            const number = doc.lineAt(from).number + (target.row ? target.row + 1 : 0)
            const line = doc.line(Math.min(number, doc.lines))
            const cell = parseRow(line.text, line.from)[target.column]
            const [start, end] = target.selection ?? [0, 0]
            const offset = (pos: number) =>
              cell
                ? cell.from + escapeCell(cell.text.replace(/\\\|/g, '|').slice(0, pos)).length
                : line.to
            view.dispatch({
              selection: { anchor: offset(start), head: offset(end) },
              annotations: Transaction.addToHistory.of(false),
              scrollIntoView: true,
            })
            view.focus()
            continue
          }
          // History infers a redo caret at the end of the insertion. When we
          // reused blank lines the actual exit line lies beyond that point.
          if (after !== undefined && view.state.selection.main.head !== after)
            view.dispatch({
              selection: { anchor: after },
              annotations: Transaction.addToHistory.of(false),
            })
          if (!focusTableCell(view, from, target.row, target.column, target.selection)) view.focus()
        }
      }
    }),
  ),
]

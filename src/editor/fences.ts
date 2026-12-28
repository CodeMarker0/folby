import { syntaxTree } from '@codemirror/language'
import { invertedEffects, isolateHistory } from '@codemirror/commands'
import {
  EditorSelection,
  EditorState,
  Prec,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
  Transaction,
  type ChangeSpec,
  type Line,
  type Range,
  type TransactionSpec,
} from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { editorOptions } from './types'
import { imeActive } from './composition'
import { metadataEnd } from './metadata'
import { changeLanguage, languageRange } from './code-language-range'
import type { SyntaxNode } from '@lezer/common'

interface FencedBlock {
  open: Line
  close: Line | null
  marker: string
  info: string
}

/** Only a parser-confirmed, top-level fence owns its closing marker.
 * A literal triple backtick in a longer example is ordinary code. */
export function fencedBlock(state: EditorState, pos: number): FencedBlock | null {
  const { doc } = state
  const line = doc.lineAt(pos)
  const first = line.from + (line.text.match(/^ {1,3}(?=[`~])/)?.[0].length ?? 0)
  const point = Math.max(first, pos)
  const side = point === line.to && point > line.from ? -1 : 1
  let node: SyntaxNode | null = syntaxTree(state).resolve(point, side)
  while (node && node.name !== 'FencedCode') node = node.parent
  if (node?.parent?.name !== 'Document' || node.firstChild?.name !== 'CodeMark') return null
  const start = node.firstChild
  const end = node.lastChild
  const open = doc.lineAt(start.from)
  if (open.from < 65536 && open.from < metadataEnd(state)) return null
  const info = node.getChild('CodeInfo')
  return {
    open,
    close: end?.name === 'CodeMark' && end.from > open.to ? doc.lineAt(end.from) : null,
    marker: state.sliceDoc(start.from, start.to),
    info: info ? state.sliceDoc(info.from, info.to) : '',
  }
}

// Keep the blank lines introduced by a toolbar wrap distinct from the
// author's own separators. Ranges follow edits to the code or its language.
class Padding extends RangeValue {
  constructor(
    readonly before: number,
    readonly after: number,
    readonly wrapped: boolean,
  ) {
    super()
  }
  readonly startSide = -1
  readonly endSide = 1
}

const edit = StateEffect.define<{
  previous: EditorSelection
  next: EditorSelection
  add?: Range<Padding>
  remove?: Range<Padding>
}>()

const generated = StateField.define<RangeSet<Padding>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    const action = tr.effects.find((e) => e.is(edit))?.value
    if (action?.remove)
      value = value.update({
        filter: (from, to, padding) =>
          from !== action.remove?.from || to !== action.remove?.to || padding !== action.remove?.value,
      })
    let next = value.map(tr.changes)
    if (action?.add) next = next.update({ add: [action.add] })
    return next
  },
})

// CodeMirror normally groups adjacent typing and deletion in one burst.
// In code, keep the start of a rapid erase undoable independently.
const typed = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => (tr.docChanged ? tr.isUserEvent('input.type') : value),
})

export const fenceHistory = [
  generated,
  typed,
  EditorState.transactionFilter.of(completeTypedClose),
  EditorState.transactionExtender.of((tr) => {
    const state = tr.startState
    if (
      !tr.isUserEvent('delete') ||
      !state.field(typed) ||
      state.facet(editorOptions).source ||
      state.field(imeActive, false) ||
      tr.annotation(isolateHistory)
    )
      return null
    return fencedBlock(state, state.selection.main.head)
      ? { annotations: isolateHistory.of('before') }
      : null
  }),
  invertedEffects.of((tr) => {
    const change = tr.effects.find((e) => e.is(edit))?.value
    return change
      ? [
          edit.of({
            previous: change.next,
            next: change.previous,
            remove: change.add,
            add: change.remove,
          }),
        ]
      : []
  }),
  // A replacement's inverse cannot infer a caret inside the inserted code.
  // Restore the recorded selection on redo so the next character stays in it.
  Prec.lowest(
    EditorView.updateListener.of(({ view, transactions }) => {
      const change = transactions.at(-1)?.effects.find((e) => e.is(edit))?.value
      if (change && !change.next.eq(view.state.selection))
        view.dispatch({
          selection: change.next,
          annotations: Transaction.addToHistory.of(false),
          scrollIntoView: true,
        })
    }),
  ),
]

function changeFence(
  state: EditorState,
  changes: ChangeSpec,
  selection: EditorSelection,
  add?: Range<Padding>,
  remove?: Range<Padding>,
): TransactionSpec {
  return {
    changes,
    selection,
    annotations: isolateHistory.of('full'),
    effects: edit.of({ previous: state.selection, next: selection, add, remove }),
    userEvent: 'input.format',
    scrollIntoView: true,
  }
}

function tracked(state: EditorState, open: Line, close: Line) {
  let frame: Range<Padding> | undefined
  state.field(generated, false)?.between(open.from, open.from, (from, to, padding) => {
    if (from === open.from && to === close.to) frame = padding.range(from, to)
  })
  return frame
}

const markerLine = /^ {0,3}(`{3,}|~{3,})[ \t]*$/

export function needsExitLine(state: EditorState) {
  const { doc } = state
  const { head, empty } = state.selection.main
  return (
    empty &&
    head === doc.length &&
    !state.facet(editorOptions).source &&
    head > 0 &&
    (metadataEnd(state) === head ||
      (markerLine.test(doc.lineAt(head).text) && fencedBlock(state, head)?.close?.to === head))
  )
}

// A final delimiter in a file without a trailing LF is a visual exit line.
// Delay writing the newline until the user actually types there.
function completeTypedClose(tr: Transaction): TransactionSpec | readonly TransactionSpec[] {
  if (!tr.docChanged || (!tr.isUserEvent('input.type') && !tr.isUserEvent('input.paste'))) return tr
  const state = tr.startState
  const { head, empty } = state.selection.main
  if (
    !empty ||
    state.readOnly ||
    state.facet(editorOptions).source ||
    state.field(imeActive, false) ||
    state.selection.ranges.length !== 1
  )
    return tr
  const { doc } = state
  const line = doc.lineAt(head)
  if (head !== line.to) return tr
  const end = tr.newSelection.main.head
  if (end <= head || tr.newDoc.length - doc.length !== end - head) return tr
  const first = tr.newDoc.sliceString(head, head + 1)
  if (first !== '\n' && needsExitLine(state))
    return [tr, { changes: { from: head, insert: '\n' }, sequential: true }]
  if (line.length > 256 || (first !== '`' && first !== '~') || end - head > 64) return tr
  const typed = markerLine.exec(tr.newDoc.sliceString(line.from, end))?.[1]
  if (!typed) return tr
  const block = fencedBlock(state, head)
  if (!block || block.open.number === line.number || !typed.startsWith(block.marker)) return tr
  const { open, close } = block
  if (close && (close.number !== line.number + 1 || !tracked(state, open, close))) return tr
  const last = tr.newDoc.line(close?.number ?? line.number)
  const after = last.to === tr.newDoc.length || tr.newDoc.line(last.number + 1).length ? '\n' : ''
  if (last.to === end && !after) return tr
  return [
    tr,
    { changes: { from: end, to: last.to, insert: after }, selection: { anchor: end }, sequential: true },
  ]
}

export function wrapFence(
  state: EditorState,
  content: string,
  marker: string,
  language: string,
  before: string,
  after: string,
  preview: boolean,
) {
  const { from, to, empty } = state.selection.main
  const open = before + marker + language + '\n'
  const body = open + content + '\n' + marker
  const start = from + open.length
  const end = from + body.length
  const next = preview
    ? EditorSelection.single(end + 1)
    : EditorSelection.single(start, start + content.length)
  return changeFence(
    state,
    { from, to, insert: body + after },
    next,
    new Padding(before.length, after.length, !empty).range(from + before.length, end),
  )
}

export function completeFence(state: EditorState, line: Line, indent: string, marker: string) {
  const body = '\n' + indent
  const insert = body + body + marker
  const after = line.number === state.doc.lines || state.doc.line(line.number + 1).length ? '\n' : ''
  return changeFence(
    state,
    { from: line.to, insert: insert + after },
    EditorSelection.single(line.to + body.length),
    new Padding(0, after.length, false).range(line.from, line.to + insert.length),
  )
}

function interior(open: Line, close: Line) {
  const start = open.to + 1
  return { start, end: Math.max(start, close.from - 1) }
}

function emptyBody(state: EditorState, open: Line, start: number, end: number) {
  if (start === end) return true
  const indent = /^ */.exec(open.text)![0]
  return end - start === indent.length && state.sliceDoc(start, end) === indent
}

// Mod-Enter leaves a block without merging its closing line with prose.
// Also accept an explicitly typed close above a generated one, but never
// remove the opener of an independently authored adjacent block.
export function leaveFence(state: EditorState, duplicateOnly = false): TransactionSpec | null {
  const { head, empty } = state.selection.main
  if (!empty || state.readOnly || state.facet(editorOptions).source || state.field(imeActive, false))
    return null
  const { doc } = state
  const line = doc.lineAt(head)
  if (duplicateOnly && (head !== line.to || !markerLine.test(line.text))) return null
  const block = fencedBlock(state, head)
  if (!block?.close) return null
  const { open, close, marker } = block
  if (close.number === line.number && close.number < doc.lines) {
    const next = doc.line(close.number + 1)
    if (next.text.trim() === marker && tracked(state, open, next)) {
      const add = next.to === doc.length || doc.line(next.number + 1).length > 0 ? '\n' : ''
      return changeFence(
        state,
        { from: close.to, to: next.to, insert: add },
        EditorSelection.single(close.to + 1),
      )
    }
  }
  // Leave splitting two independent blocks to ordinary Enter.
  if (
    duplicateOnly &&
    (close.number !== line.number || (close.number < doc.lines && doc.line(close.number + 1).length))
  )
    return null
  const target = EditorSelection.single(close.to + 1)
  return close.to < doc.length && !doc.line(close.number + 1).length
    ? { selection: target, scrollIntoView: true, userEvent: 'select' }
    : changeFence(state, { from: close.to, insert: '\n' }, target)
}

// A hidden closing line is not an editable line of code. Check the visual
// move first so a soft wrap within the last code line remains navigable.
export function crossFence(view: EditorView, forward: boolean, vertical: boolean) {
  const { state } = view
  const {
    doc,
    selection: { main },
  } = state
  if (
    !main.empty ||
    state.facet(editorOptions).source ||
    view.compositionStarted ||
    state.field(imeActive, false)
  )
    return false
  const row = doc.lineAt(main.head)
  if (!vertical && main.head !== (forward ? row.to : row.from)) return false
  const n = row.number + (forward ? 1 : -1)
  if (n < 1 || n > doc.lines) return false
  const line = doc.line(n)
  if (!markerLine.test(line.text)) return false
  const block = fencedBlock(state, line.from)
  if (!block?.close || block.close.number !== n) return false
  if (vertical && doc.lineAt(view.moveVertically(main, forward).head).number === row.number) return false
  const anchor = forward ? Math.min(doc.length, line.to + 1) : Math.max(block.open.to, line.from - 1)
  view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select' })
  return true
}

function unwrap(state: EditorState, open: Line, close: Line, deleting = false) {
  const { start, end } = interior(open, close)
  const { anchor, head, from, to } = state.selection.main
  const frame = tracked(state, open, close)
  let left = open.from,
    right = close.to
  const blank = emptyBody(state, open, start, end)
  // Only consume the exact padding we added. Preserve existing paragraphs
  // and never join newly written code onto adjacent prose.
  if (frame && (blank || frame.value.wrapped || (deleting && from <= start && to >= end))) {
    const { before, after } = frame.value
    if (left >= before && state.sliceDoc(left - before, left) === '\n'.repeat(before)) left -= before
    if (state.sliceDoc(right, right + after) === '\n'.repeat(after)) right += after
  } else if (blank && !frame && right < state.doc.length) right++
  const inside = (p: number) => Math.max(start, Math.min(end, p))
  const cutStart = deleting ? inside(from) : end
  const cutEnd = deleting ? inside(to) : end
  const next = (p: number) => (blank ? left : left + inside(p) - start)
  const selection = deleting
    ? EditorSelection.single(next(from))
    : EditorSelection.single(next(anchor), next(head))
  const insert = blank ? '' : state.doc.slice(start, cutStart).append(state.doc.slice(cutEnd, end))
  return changeFence(state, { from: left, to: right, insert }, selection, undefined, frame)
}

/** A repeated toolbar command removes the enclosing pair, never inserts
 * another opening fence inside its own content. */
export function toggleFence(state: EditorState, language: string) {
  const { from, to } = state.selection.main
  const block = fencedBlock(state, from)
  if (!block) return null
  const { open, close, marker } = block
  if (!close || to > close.to + 1) return null
  if (!language) return unwrap(state, open, close)
  const range = languageRange(state, open.from + open.text.indexOf(marker))
  const change = range && changeLanguage(range, language)
  const delta = change ? change.insert.length - (change.to - change.from) : 0
  const next = EditorSelection.single(Math.min(close.to + 1, state.doc.length) + delta)
  return change ? changeFence(state, change, next) : { selection: next, scrollIntoView: true }
}

// A selection extending beyond a block may take one marker and leave
// the other to consume the rest of the document. Keep only the unselected
// code on each side. A selection wholly inside a body is always native.
function crossingSelection(state: EditorState, first: FencedBlock | null): TransactionSpec | null {
  const { from, to } = state.selection.main
  const last = fencedBlock(state, to)
  const left = first?.close && from > first.open.from && to > first.close.to ? first : null
  const right =
    last?.close && from < last.open.from && to > last.open.from && to < last.close.to ? last : null
  if (!left && !right) return null
  let before = '',
    after = ''
  if (left?.close) {
    const { start, end } = interior(left.open, left.close)
    if (start < from) before = state.sliceDoc(start, Math.min(from, end))
  }
  if (right?.close) {
    const { start, end } = interior(right.open, right.close)
    if (end > to) after = state.sliceDoc(Math.max(to, start), end)
  }
  const begin = left?.open.from ?? from
  return changeFence(
    state,
    { from: begin, to: right?.close?.to ?? to, insert: before + after },
    EditorSelection.single(begin + before.length),
  )
}

/** Remove a live fence as one structural edit. Ordinary characters,
 * including language names and the last character of code, remain native. */
export function deleteFence(state: EditorState, direction: -1 | 1): TransactionSpec | null {
  if (
    state.readOnly ||
    state.facet(editorOptions).source ||
    state.field(imeActive, false) ||
    state.selection.ranges.length !== 1
  )
    return null
  const { doc } = state
  const { from, to, empty } = state.selection.main
  const line = doc.lineAt(from)
  const backward = direction < 0
  let block = fencedBlock(state, from)
  if (!empty && (!block?.close || to > block.close.to)) return crossingSelection(state, block)
  let adjacent = false
  if (!block && empty) {
    if (backward && from === line.from && from > 0) block = fencedBlock(state, from - 1)
    if (!backward && from === line.to && from < doc.length) block = fencedBlock(state, from + 1)
    adjacent = true
  }
  if (!block?.close) return null
  const { open, close, marker } = block
  const { start, end } = interior(open, close)
  const openStart = open.from + open.text.indexOf(marker)
  const openEnd = openStart + marker.length
  if (!empty) {
    if (to > close.to || (from >= start && to <= end) || (from >= openEnd && to <= open.to)) return null
    return unwrap(state, open, close, true)
  }
  const blank = emptyBody(state, open, start, end)
  if (
    (backward && from === open.from && from > 0) ||
    (!backward && from === close.to && from < doc.length)
  ) {
    return { selection: { anchor: from + direction }, scrollIntoView: true, userEvent: 'select' }
  }
  if (adjacent || (backward ? from === close.to : from === open.from)) {
    if (!blank)
      return { selection: { anchor: backward ? end : start }, scrollIntoView: true, userEvent: 'select' }
    return unwrap(state, open, close, true)
  }
  const at = backward ? from - 1 : from
  if (
    (at >= openStart && at < openEnd) ||
    (at >= close.from && at < close.to) ||
    at === open.to ||
    at === close.from - 1 ||
    (blank && from >= start && from <= end)
  )
    return unwrap(state, open, close, true)
  return null
}

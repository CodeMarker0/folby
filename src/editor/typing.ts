import { isolateHistory } from '@codemirror/commands'
import {
  EditorState,
  StateEffect,
  StateField,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state'

// A fixed nesting order keeps emphasis next to the text, even if buttons
// were pressed in a different order. No delimiters exist before input.
export const styles = {
  underline: ['<u>', '</u>', 'Underline'],
  highlight: ['==', '==', 'Highlight'],
  strike: ['~~', '~~', 'Strikethrough'],
  italic: ['*', '*', 'Emphasis'],
  bold: ['**', '**', 'StrongEmphasis'],
}
export type Style = keyof typeof styles
export function isStyle(action: string | undefined): action is Style {
  return !!action && Object.hasOwn(styles, action)
}
const order = Object.keys(styles) as Style[]
const setStyles = StateEffect.define<readonly Style[]>()
const none: readonly Style[] = []
export const clearTyping = setStyles.of(none)

// Only the formatting produced at this caret is eligible for automatic
// cleanup. A hand-typed run of stars may be a horizontal rule.
interface Pair {
  start: number
  left: string
  right: string
}
export const insertedPair = StateEffect.define<Pair>()
export const lastPair = StateField.define<Pair | undefined>({
  create: () => undefined,
  update(pair, tr) {
    for (const effect of tr.effects) if (effect.is(insertedPair)) return effect.value
    if (!pair) return
    if (tr.docChanged) {
      if (!tr.isUserEvent('input.type') && !tr.isUserEvent('delete.backward')) return
      const head = tr.newSelection.main.head
      if (head <= pair.start || tr.newDoc.sliceString(head, head + pair.right.length) !== pair.right)
        return
    } else if (tr.selection && !tr.selection.eq(tr.startState.selection)) return
    return pair
  },
})

export const typing = StateField.define<readonly Style[]>({
  create: () => none,
  update(current, tr) {
    for (const effect of tr.effects) if (effect.is(setStyles)) return effect.value
    if (tr.docChanged || (tr.selection && !tr.selection.eq(tr.startState.selection))) return none
    return current
  },
  provide: () => [lastPair, EditorState.transactionFilter.of(styleInput)],
})

export function pending(state: EditorState) {
  return state.field(typing, false) ?? none
}

export function setTyping(at: number, marks: readonly Style[]): TransactionSpec {
  return {
    selection: { anchor: at },
    effects: setStyles.of(marks),
    annotations: Transaction.addToHistory.of(false),
    scrollIntoView: true,
  }
}

export function wrapTyped(marks: readonly Style[], text: string, from: number) {
  if (!marks.length || !text.trim() || /[\r\n]/.test(text)) return
  let left = '',
    right = ''
  for (const name of order) {
    if (!marks.includes(name)) continue
    left += styles[name][0]
    right = styles[name][1] + right
  }
  const start = text.length - text.trimStart().length
  const end = text.trimEnd().length
  const insert = text.slice(0, start) + left + text.slice(start, end) + right + text.slice(end)
  return {
    insert,
    cursor: end < text.length ? insert.length : end + left.length,
    pair: { left, right, start: from + start + left.length },
  }
}

function styleInput(tr: Transaction): TransactionSpec | readonly TransactionSpec[] {
  const state = tr.startState
  if (!tr.docChanged || state.readOnly || state.selection.ranges.length !== 1) return tr
  const marks = pending(state)
  const pair = state.field(lastPair)
  if (!marks.length && !pair) return tr
  const { head, empty } = state.selection.main
  const end = tr.newSelection.main.head
  if (!empty || !tr.newSelection.main.empty || tr.newDoc.length - state.doc.length !== end - head)
    return tr
  if (
    pair &&
    tr.isUserEvent('delete.backward') &&
    end < head &&
    end === pair.start &&
    tr.newDoc.sliceString(end - pair.left.length, end + pair.right.length) === pair.left + pair.right
  ) {
    return [
      tr,
      {
        changes: { from: end - pair.left.length, to: end + pair.right.length },
        selection: { anchor: end - pair.left.length },
        sequential: true,
        annotations: isolateHistory.of('full'),
      },
    ]
  }
  if (!marks.length || end <= head || (!tr.isUserEvent('input.type') && !tr.isUserEvent('input.paste')))
    return tr
  let insertion = true
  tr.changes.iterChangedRanges((from, to) => {
    if (from !== head || to !== head) insertion = false
  })
  if (!insertion) return tr
  const text = tr.newDoc.sliceString(head, end)
  if (/^[ \t]+$/.test(text)) return [tr, { effects: setStyles.of(marks) }]
  // The virtual line after a closing code fence can materialize with this edit.
  const from = text.startsWith('\n') && text.length > 1 ? head + 1 : head
  const wrapped = wrapTyped(marks, text.slice(from - head), from)
  if (!wrapped) return tr
  return [
    tr,
    {
      changes: { from, to: end, insert: wrapped.insert },
      selection: { anchor: from + wrapped.cursor },
      effects: insertedPair.of(wrapped.pair),
      sequential: true,
      annotations: isolateHistory.of('before'),
    },
  ]
}

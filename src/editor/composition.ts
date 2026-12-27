import { isolateHistory } from '@codemirror/commands'
import { StateEffect, StateField, type ChangeSet, type EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { clearTyping, insertedPair, pending as pendingStyles, wrapTyped } from './typing'

const composing = StateEffect.define<boolean>()
export const imeActive = StateField.define<boolean>({
  create: () => false,
  update(active, tr) {
    for (const effect of tr.effects) if (effect.is(composing)) return effect.value
    return active
  },
})

/**
 * Chromium ends an aborted preedit over a selection by removing the candidate
 * and sending an empty compositionend. A real delete/cut also produces an
 * empty value, so require both composition evidence and the expected text.
 */
export class Preedit {
  private cleared = false
  private otherEdit = false
  private seen = false
  cancelled = false

  constructor(
    readonly original: string,
    readonly from: number,
    readonly to: number,
  ) {}

  get clearingCandidate() {
    return this.cleared && !this.otherEdit
  }

  input(event: InputEvent) {
    // Chromium can deliver a native history action while the IME owns the
    // text. Undoing that transaction leaves the next candidate or Escape
    // acting on the original selection. Keep history outside the preedit.
    if (event.cancelable && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
      event.preventDefault()
      return
    }
    this.seen = true
    if (
      event.inputType === 'insertCompositionText' ||
      event.inputType === 'deleteCompositionText' ||
      event.inputType === 'deleteByComposition'
    ) {
      this.cleared = !event.data
    } else if (!event.isComposing) this.otherEdit = true
  }

  end(event: CompositionEvent) {
    this.cancelled = !event.data && !this.otherEdit && (this.cleared || !this.seen)
  }

  shouldRestore(current: string) {
    if (!this.cancelled) return false
    return (
      current === this.original ||
      (current.length === this.original.length - (this.to - this.from) &&
        current === this.original.slice(0, this.from) + this.original.slice(this.to))
    )
  }
}

// Apply a transaction once to the shell's LF-normalized copy. During IME
// input the live candidates already exist in CodeMirror's document.
export function applyChanges(text: string, changes: ChangeSet) {
  let next = '',
    offset = 0
  changes.iterChanges((from, to, _a, _b, inserted) => {
    next += text.slice(offset, from) + inserted.toString()
    offset = to
  })
  return next + text.slice(offset)
}

interface Pending {
  before: EditorState
  addedLine: boolean
  scroll: ReturnType<EditorView['scrollSnapshot']>
  edit: Preedit
  changes?: ChangeSet
  ended: boolean
}

/**
 * Keep the browser's IME text editable but isolate it from storage callbacks.
 * The shell can synchronously finish before moving to a different document.
 */
export class BodyComposition {
  private pending?: Pending
  private listeners = new AbortController()

  constructor(
    private view: EditorView,
    private current: () => string,
    private completed: (text: string, changes?: ChangeSet) => void,
    needsLine: (state: EditorState) => boolean,
  ) {
    const dom = view.contentDOM
    const signal = this.listeners.signal
    const begin = (nativeDelete: boolean) => {
      if (view.state.readOnly) return
      if (this.pending?.ended) this.apply(this.pending)
      if (this.pending) return
      const before = view.state
      const { from, to } = before.selection.main
      // Materialise a virtual exit line before the browser owns the
      // preedit node. Moving it after the first letter breaks composition.
      const addedLine = !nativeDelete && needsLine(before)
      this.pending = {
        before,
        addedLine,
        scroll: view.scrollSnapshot(),
        edit: new Preedit(this.current(), from, to),
        ended: false,
      }
      // A single native replacement across different DOM spans may make
      // Chromium restart composition after the first letter. Collapse it in
      // the text model before the first mutation. This also covers widgets.
      view.dispatch({
        changes: addedLine
          ? { from, insert: '\n' }
          : nativeDelete || from === to
            ? undefined
            : { from, to },
        selection: addedLine
          ? { anchor: from + 1 }
          : nativeDelete || from === to
            ? undefined
            : { anchor: from },
        userEvent: 'input.type',
        effects: [composing.of(true), clearTyping],
        annotations: isolateHistory.of('before'),
      })
    }
    dom.addEventListener(
      'compositionstart',
      (event) => {
        if (event.target === dom) begin(false)
      },
      { capture: true, signal },
    )
    dom.addEventListener(
      'beforeinput',
      (event) => {
        if (event.target !== dom) return
        // WebKitGTK deletes the selected text before compositionstart. Keep
        // it in the same undo group, without issuing a second deletion.
        if (event.inputType === 'deleteByComposition') begin(true)
        const pending = this.pending
        if (!pending) return
        pending.edit.input(event)
        if (event.defaultPrevented) return
        // Some default browser actions (e.g. native delete and undo) finish
        // the preedit without a separate compositionend.
        if (!event.isComposing && !event.inputType.includes('Composition')) {
          queueMicrotask(() => this.apply(pending))
        }
      },
      { capture: true, signal },
    )
    dom.addEventListener(
      'compositionend',
      (event) => {
        const pending = this.pending
        if (event.target !== dom || !pending) return
        pending.edit.end(event)
        pending.ended = true
        // Let CodeMirror's mutation observer consume the last DOM change.
        queueMicrotask(() => this.apply(pending))
      },
      { signal },
    )
    dom.addEventListener(
      'blur',
      () => {
        const edit = this.pending
        if (edit) queueMicrotask(() => this.apply(edit))
      },
      { signal },
    )
  }

  get active() {
    return !!this.pending
  }

  record(changes: ChangeSet) {
    const pending = this.pending
    if (!pending) return
    pending.changes = pending.changes ? pending.changes.compose(changes) : changes
  }

  finish() {
    const pending = this.pending
    if (!pending) return
    const focused = !pending.ended && this.view.hasFocus
    if (focused) this.view.contentDOM.blur()
    this.apply(pending)
    if (focused && this.view.dom.isConnected) this.view.focus()
  }

  private apply(pending: Pending) {
    if (this.pending !== pending) return
    const { edit, before, scroll } = pending
    const view = this.view
    let current = pending.changes ? applyChanges(edit.original, pending.changes) : edit.original
    if (edit.shouldRestore(current) || (pending.addedLine && current === edit.original + '\n')) {
      this.pending = undefined
      // Restore the previous history as well. Cancelling must leave neither
      // an empty undo step nor a redo step which could delete the selection.
      const focused = view.hasFocus
      view.setState(before)
      view.dispatch({ effects: scroll })
      if (focused) view.focus()
      this.completed(edit.original)
    } else {
      // Let the IME own the unmarked candidate. Wrap just its final insertion
      // while record() can still combine it with the same change and undo step.
      const marks = pendingStyles(before)
      const from = edit.from + Number(pending.addedLine)
      const to = view.state.selection.main.head
      if (
        marks.length &&
        edit.from === edit.to &&
        to > from &&
        current.length - edit.original.length === to - edit.from
      ) {
        const wrapped = wrapTyped(marks, current.slice(from, to), from)
        if (wrapped) {
          view.dispatch({
            changes: { from, to, insert: wrapped.insert },
            selection: { anchor: from + wrapped.cursor },
            effects: insertedPair.of(wrapped.pair),
            userEvent: 'input.type.compose',
          })
          current = applyChanges(edit.original, pending.changes!)
        }
      }
      this.pending = undefined
      // History otherwise reconstructs the redo caret from the inverse
      // changes. When the pinyin and following prose share a character,
      // that inferred position may be inside the untouched suffix.
      view.dispatch({
        selection: view.state.selection,
        effects: composing.of(false),
        annotations: isolateHistory.of('after'),
      })
      this.completed(current, current !== edit.original ? pending.changes : undefined)
    }
  }

  destroy() {
    this.pending = undefined
    this.listeners.abort()
  }
}

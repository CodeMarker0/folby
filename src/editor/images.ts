import { invertedEffects, isolateHistory } from '@codemirror/commands'
import { StateEffect, StateField, type EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { replaceSelected } from './commands'
import { imeActive } from './composition'
import { renderedImage } from './decorations'
import { editorOptions } from './types'

// Inserting a file leaves the caret on a new line. Only that insertion
// owns the extra separators. Never infer them from an existing document.
type Insertion = { from: number; start: number; end: number; to: number }
const remember = StateEffect.define<Insertion | undefined>()
export const imageInsertion = StateField.define<Insertion | undefined>({
  create: () => undefined,
  update(value, tr) {
    if (tr.docChanged) return tr.effects.find((effect) => effect.is(remember))?.value
    if (tr.selection && !tr.selection.eq(tr.startState.selection)) return
    return value
  },
  provide: (field) =>
    invertedEffects.of((tr) =>
      tr.effects.some((effect) => effect.is(remember)) ? [remember.of(tr.startState.field(field))] : [],
    ),
})

export function insertImage(state: EditorState, prefix: string, markdown: string, suffix: string) {
  const { from } = state.selection.main
  const start = from + prefix.length
  const end = start + markdown.length
  return {
    ...replaceSelected(state, prefix + markdown + suffix),
    effects: remember.of({ from, start, end, to: end + suffix.length }),
    annotations: isolateHistory.of('full'),
  }
}

export function eraseImage(view: EditorView, direction: -1 | 1) {
  const { state } = view
  const { head, empty } = state.selection.main
  if (
    !empty ||
    state.readOnly ||
    state.facet(editorOptions).source ||
    view.compositionStarted ||
    state.field(imeActive)
  )
    return false
  const inserted = state.field(imageInsertion)
  const justInserted = direction < 0 && inserted?.to === head ? inserted : undefined
  const image = renderedImage(view, justInserted?.end ?? head, direction)
  if (!image || (justInserted && image.from !== justInserted.start)) return false
  const { from, to } = justInserted ?? image
  view.dispatch({
    changes: { from, to },
    selection: { anchor: from },
    effects: justInserted ? remember.of(undefined) : undefined,
    annotations: isolateHistory.of('full'),
    userEvent: direction < 0 ? 'delete.backward' : 'delete.forward',
    scrollIntoView: true,
  })
  return true
}

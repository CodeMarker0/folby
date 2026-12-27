import { Facet, type ChangeSet, type EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

export type EditorCommand =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'underline'
  | 'highlight'
  | 'code'
  | 'math'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'paragraph'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'quote'
  | 'codeBlock'
  | 'link'
  | 'image'
  | 'table'
  | 'mathBlock'
  | 'hr'
  | 'undo'
  | 'redo'
  | 'selectAll'
  | 'find'
  | 'replace'
  | 'findNext'
  | 'findPrevious'
  | 'indent'
  | 'outdent'

/** Positions are UTF-16 offsets in the LF-normalized Markdown document. */
export interface EditorSelectionInfo {
  from: number
  to: number
  text: string
  /** Both the line number and the column number are one-based. */
  line: number
  column: number
}

export interface EditorOptions {
  text?: string
  source?: boolean
  focusMode?: boolean
  typewriter?: boolean
  readOnly?: boolean
  placeholder?: string
  spellcheck?: boolean
  /** Delta from the preceding committed text. IME drafts are private to the view. */
  onChange?: (text: string, changes?: ChangeSet) => void
  onSelection?: (selection: EditorSelectionInfo) => void
  onCellFormat?: () => void
  onLink?: (href: string) => void
  /** Return '' to block an image. No source is loaded without this callback. */
  resolveImage?: (src: string, lifetime: AbortSignal) => string | Promise<string>
  onImageFile?: (file: File) => void
  /** Returning true indicates that the shell handled the command. */
  onCommand?: (action: EditorCommand) => boolean
}

export interface EditorSnapshot {
  markdown: string
  state: EditorState
  scrollTop: number
  scrollLeft: number
  scroll: ReturnType<EditorView['scrollSnapshot']>
  search?: SearchPanelState
}

export interface SearchPanelState {
  expanded: boolean
  focus?: { name: 'search' | 'replace'; start: number; end: number }
}

export const editorOptions = Facet.define<EditorOptions, EditorOptions>({
  combine: (values) => values[0] ?? {},
})

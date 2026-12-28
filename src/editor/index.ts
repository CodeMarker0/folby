import { ReadingPosition, alignTableRow, settleJump } from './position'
import { getLocale, t } from '../i18n'
import {
  history,
  indentLess,
  indentMore,
  isolateHistory,
  insertNewline,
  redo,
  selectAll,
  standardKeymap,
  undo,
} from '@codemirror/commands'
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown'
import { indentUnit, syntaxTree } from '@codemirror/language'
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  searchPanelOpen,
  setSearchQuery,
} from '@codemirror/search'
import type { SyntaxNode } from '@lezer/common'
import { Compartment, EditorState, Text, findClusterBreak, type Extension } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { editorShortcut } from './shortcuts'
import { activeCommands, format, replaceSelected } from './commands'
import { clearTyping, pending, typing } from './typing'
import { applyChanges, BodyComposition, imeActive } from './composition'
import { codeLanguageCompletions } from './code-language-picker'
import { blockDecorations, explicitCursor, liveMarkdown } from './decorations'
import { previewDiagram } from './diagram'
import {
  completeFence,
  crossFence,
  deleteFence,
  fenceHistory,
  leaveFence,
  needsExitLine,
} from './fences'
import { highlighting } from './language'
import { eraseImage, imageInsertion, insertImage } from './images'
import { dragSession } from './drag'
import { longLines } from './long-lines'
import { metadataEnd } from './metadata'
import { documentMarkdown, refreshWindow, structure } from './manuscript'
import { findPanel, showSearch, searchPanelState, restorePanel } from './search'
import { cellEdit, focusedTable, tableImagePosition } from './table'
import { createTableOnEnter } from './table-create'
import { refreshVisibleImages } from './widgets'
import {
  editorOptions,
  type EditorCommand,
  type EditorOptions,
  type EditorSelectionInfo,
  type EditorSnapshot,
} from './types'
import './editor.css'

export type { EditorCommand, EditorOptions, EditorSnapshot } from './types'

function selectionInfo(state: EditorState): EditorSelectionInfo {
  const { from, to, head } = state.selection.main
  const line = state.doc.lineAt(head)
  return { from, to, line: line.number, column: head - line.from + 1, text: state.sliceDoc(from, to) }
}

// External offsets (for example, a saved cursor after a file was modified
// elsewhere) can land inside an emoji, a flag or a combining sequence.
// Browser IMEs snap those DOM positions inconsistently and can replace the
// remainder of the character. Put a collapsed caret at a valid boundary.
function safeCaret(doc: Text, pos: number) {
  const row = doc.lineAt(pos)
  if (pos === row.from || pos === row.to) return pos
  const prior = findClusterBreak(row.text, pos - row.from, false)
  return row.from + findClusterBreak(row.text, prior)
}

function backIntoProperties(view: EditorView) {
  const { state } = view
  const { head, empty } = state.selection.main
  if (!empty || !head || state.facet(editorOptions).source || state.field(imeActive)) return false
  const end = metadataEnd(state)
  if (!end || head !== Math.min(end + 1, state.doc.length)) return false
  // Reveal the delimiter before deleting any of it or joining the body to it.
  view.dispatch({
    selection: { anchor: Math.min(head - 1, end) },
    userEvent: 'select',
    scrollIntoView: true,
  })
  return true
}

/** The first visual column of a heading, quote or list follows its marker. */
function firstColumn(view: EditorView, key: 'Home' | 'Backspace' | 'Enter') {
  const { state } = view
  const { head, empty } = state.selection.main
  if (!empty || state.facet(editorOptions).source) return false
  const line = state.doc.lineAt(head)
  const match = /^( {0,3})(#{1,6}|>|(?:[-+*]|\d+[.)])(?:[ \t]+\[[ xX]\])?)[ \t]+/.exec(line.text)
  if (!match) return false
  const start = line.from + match[1].length,
    end = line.from + match[0].length
  const node = syntaxTree(state).resolve(start, 1)
  if (!['HeaderMark', 'ListMark', 'QuoteMark'].includes(node.name)) return false
  if (key === 'Home' && head !== end) {
    view.dispatch({ selection: { anchor: end }, userEvent: 'select', scrollIntoView: true })
    return true
  }
  if (head !== end || state.readOnly) return false
  if (key === 'Backspace' && node.name === 'HeaderMark') {
    view.dispatch({ changes: { from: start, to: end }, userEvent: 'delete.backward' })
    return true
  }
  if (key === 'Enter' && node.name === 'HeaderMark' && line.to > end) {
    view.dispatch({
      changes: { from: line.from, insert: '\n' },
      selection: { anchor: end + 1 },
      userEvent: 'input.type',
      scrollIntoView: true,
    })
    return true
  }
  return false
}

function closeFence(view: EditorView, exit = false) {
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
  const leave = leaveFence(state, !exit)
  if (leave) {
    view.dispatch(leave)
    return true
  }
  if (exit) return false
  const line = state.doc.lineAt(head)
  if (head !== line.to) return false
  const fence = /^( {0,3})(`{3,}|~{3,}|\$\$)[ \t]*[\w+#.-]*\s*$/.exec(line.text)
  if (!fence) return false
  const block = syntaxTree(state).resolve(line.from + fence[1].length, 1)
  const parent = block.name === 'CodeMark' ? block.parent : block
  if (!parent || parent.from !== line.from + fence[1].length) return false
  if (parent.name !== 'DisplayMath' && parent.name !== 'FencedCode') return false
  if (parent.name === 'FencedCode') {
    if (parent.lastChild?.name === 'CodeMark' && parent.lastChild.from > head) return false
    view.dispatch(completeFence(state, line, fence[1], fence[2]))
    return true
  }
  if (parent.to > head && state.doc.lineAt(parent.to).text.trim().startsWith(fence[2])) return false
  const body = '\n' + fence[1]
  view.dispatch(replaceSelected(state, body + body + fence[2], body.length))
  return true
}

function eraseFence(view: EditorView, direction: -1 | 1) {
  if (view.compositionStarted) return false
  const spec = deleteFence(view.state, direction)
  if (!spec) return false
  view.dispatch(spec)
  return true
}

const preview = new Compartment()
const rendering: Extension = [
  structure,
  refreshWindow,
  documentMarkdown,
  highlighting,
  liveMarkdown,
  codeLanguageCompletions,
  longLines,
]

export function releaseRendering(snapshot: EditorSnapshot) {
  if (preview.get(snapshot.state) !== rendering) return
  snapshot.state = snapshot.state.update({ effects: preview.reconfigure([]) }).state
}

// A different phrases facet makes CodeMirror replace the entire view and discard
// scroll effects. Keep it stable for layout and theme changes.
function editorPhrases() {
  return EditorState.phrases.of({
    'current match': t('当前匹配'),
    'on line': t('所在行'),
    'replaced match on line $': t('已替换第 $ 行的匹配内容'),
    'replaced $ matches': t('已替换 $ 处'),
  })
}

// Short documents keep the same minimum height when typography changes.
// Switch a reusable theme to invalidate CodeMirror's cached line heights.
const layout = new Compartment()
const layoutTheme = EditorView.theme({})

function configureEditor(options: EditorOptions, phrases: Extension): Extension {
  return [
    editorOptions.of(options),
    EditorState.readOnly.of(!!options.readOnly),
    phrases,
    EditorView.contentAttributes.of({
      'aria-label': t('Markdown 编辑器'),
      'aria-multiline': 'true',
      spellcheck: String(!!options.spellcheck),
      autocapitalize: 'off',
      autocorrect: 'off',
    }),
    EditorView.editorAttributes.of({
      class: [
        'qy-editor',
        options.source ? 'qy-source' : 'qy-live',
        options.focusMode && 'qy-focus',
        options.typewriter && 'qy-typewriter',
      ]
        .filter(Boolean)
        .join(' '),
    }),
    options.placeholder ? placeholder(options.placeholder) : [],
    options.source ? lineNumbers() : [],
  ]
}

const centerTyping = EditorState.transactionExtender.of((tr) => {
  if (
    !tr.startState.facet(editorOptions).typewriter ||
    tr.effects.includes(cellEdit) ||
    tr.isUserEvent('move') ||
    tr.isUserEvent('select.table.move')
  )
    return null
  if (tr.isUserEvent('select.pointer') || !tr.newSelection.main.empty) return null
  if (!tr.docChanged && !tr.selection) return null
  if (tr.isUserEvent('select.outline') || tr.isUserEvent('select.layout')) return null
  return { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) }
})

function handleImage(view: EditorView, data: DataTransfer | null) {
  const { onImageFile } = view.state.facet(editorOptions)
  if (!onImageFile || view.state.readOnly || !data?.files.length) return false
  const images = Array.from(data.files).filter((file) => /^image\//.test(file.type))
  if (!images.length) return false
  for (const image of images) onImageFile(image)
  return true
}

const interactions = EditorView.domEventHandlers({
  beforeinput(event, view) {
    if (
      event.target === view.contentDOM &&
      event.cancelable &&
      !event.defaultPrevented &&
      !event.isComposing &&
      (event.inputType === 'deleteContentBackward' || event.inputType === 'deleteContentForward')
    )
      return eraseImage(view, event.inputType === 'deleteContentBackward' ? -1 : 1)
    // A multiline insertText (e.g. a text-expansion service) can make
    // Chromium rebuild several contenteditable blocks. During reconciliation
    // an empty line at the edge of the viewport may be lost. Apply the full
    // payload against the model before the native DOM mutation begins.
    if (
      event.target !== view.contentDOM ||
      !event.cancelable ||
      event.defaultPrevented ||
      event.inputType !== 'insertText' ||
      !event.data ||
      !/[\r\n]/.test(event.data) ||
      event.isComposing ||
      view.composing ||
      view.state.field(imeActive) ||
      view.state.readOnly
    )
      return false
    event.preventDefault()
    view.dispatch({
      ...view.state.replaceSelection(event.data),
      userEvent: 'input.type',
      annotations: isolateHistory.of('full'),
      scrollIntoView: true,
    })
    return true
  },
  paste(event, view) {
    const data = event.clipboardData
    if (handleImage(view, data)) return true
    // Some WebKitGTK builds expose a PNG only through the async clipboard
    // API. Never read outside an explicit paste, or intercept text/HTML.
    const { onImageFile } = view.state.facet(editorOptions)
    if (
      !event.isTrusted ||
      !navigator.platform.startsWith('Linux') ||
      !onImageFile ||
      view.state.readOnly ||
      !navigator.clipboard?.read ||
      !data ||
      data.types.length ||
      data.items.length ||
      data.getData('text/plain')
    )
      return false
    const doc = view.state.doc
    void navigator.clipboard
      .read()
      .then(async (items) => {
        for (const item of items) {
          if (!item.types.includes('image/png')) continue
          const png = await item.getType('image/png')
          if (doc === view.state.doc && !view.state.readOnly && view.hasFocus)
            onImageFile(new File([png], t('粘贴图片.png'), { type: 'image/png' }))
          return
        }
      })
      .catch(() => {
        /* Empty or inaccessible clipboard. */
      })
    return true
  },
  drop(event, view) {
    const data = event.dataTransfer
    if (!data?.files.length || !view.state.facet(editorOptions).onImageFile || view.state.readOnly)
      return false
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
    if (pos != null && Array.from(data.files).some((f) => /^image\//.test(f.type))) {
      view.dispatch({ selection: { anchor: pos } })
    }
    return handleImage(view, data)
  },
  mousedown(event, view) {
    if (!(event.target instanceof Element) || event.button !== 0) return false
    const href = event.target.closest<HTMLElement>('[data-qy-link]')?.dataset.qyLink
    const direct = !event.altKey && !event.shiftKey && event.target.closest('[data-qy-jump]')
    if (!(event.ctrlKey || event.metaKey || direct)) return false
    const note = event.target.closest<HTMLElement>('[data-qy-note]')?.dataset.qyNote
    if (note) {
      const anchor = Number(note)
      view.dispatch({
        selection: { anchor },
        effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
      })
      view.focus()
      return true
    }
    if (!href) return false
    view.state.facet(editorOptions).onLink?.(href)
    return true
  },
})

export class MarkdownEditor {
  readonly view: EditorView
  private readonly settings = new Compartment()
  private readonly composition: BodyComposition
  private options: EditorOptions
  private locale = getLocale()
  private phrases = editorPhrases()
  private markdown = ''
  private readonly reading = new ReadingPosition()

  constructor(parent: HTMLElement, { text = '', ...options }: EditorOptions = {}) {
    this.options = options
    this.view = new EditorView({ parent, state: this.makeState(text) })
    this.composition = new BodyComposition(
      this.view,
      () => this.markdown,
      (text, changes) => {
        this.markdown = text
        if (changes) this.options.onChange?.(text, changes)
        this.options.onSelection?.(this.selection)
      },
      needsExitLine,
    )
  }

  private makeState(text: string, cursor = 0) {
    const doc = text.replace(/\r\n?/g, '\n')
    this.markdown = doc
    const document = Text.of(doc.split('\n'))
    // An implicit caret at zero would open the properties widget on autofocus.
    if (cursor === 0 && !this.options.source) {
      const end = metadataEnd({ doc: document })
      if (end) cursor = Math.min(end + 1, document.length)
    }
    return EditorState.create({
      doc: document,
      selection: { anchor: safeCaret(document, Math.min(doc.length, Math.max(cursor, 0))) },
      extensions: [
        this.settings.of(configureEditor(this.options, this.phrases)),
        layout.of([]),
        EditorView.lineWrapping,
        history(),
        typing,
        fenceHistory,
        imageInsertion,
        imeActive,
        dragSession,
        indentUnit.of('  '),
        EditorState.tabSize.of(4),
        explicitCursor,
        preview.of(rendering),
        findPanel,
        interactions,
        createTableOnEnter,
        centerTyping,
        alignTableRow,
        EditorView.domEventHandlers({
          keydown: (event) => {
            const action = editorShortcut(event)
            if (!action || this.composing) return false
            this.command(action)
            // An empty history must not fall through to browser editing.
            return true
          },
        }),
        keymap.of([
          { key: 'ArrowDown', run: (view) => crossFence(view, true, true) },
          { key: 'ArrowUp', run: (view) => crossFence(view, false, true) },
          { key: 'ArrowRight', run: (view) => crossFence(view, true, false) },
          { key: 'ArrowLeft', run: (view) => crossFence(view, false, false) },
          { key: 'Home', run: (view) => firstColumn(view, 'Home') },
          { key: 'Mod-Enter', run: (view) => closeFence(view, true) },
          { key: 'Enter', run: (view) => closeFence(view) || firstColumn(view, 'Enter') },
          {
            key: 'Enter',
            run: insertNewlineContinueMarkupCommand({ nonTightLists: false }),
            shift: insertNewline,
          },
          {
            key: 'Backspace',
            run: (view) =>
              backIntoProperties(view) ||
              eraseImage(view, -1) ||
              eraseFence(view, -1) ||
              firstColumn(view, 'Backspace') ||
              deleteMarkupBackward(view),
          },
          { key: 'Delete', run: (view) => eraseImage(view, 1) || eraseFence(view, 1) },
          { key: 'F3', run: findNext, shift: findPrevious, preventDefault: true },
          {
            key: 'Escape',
            run: (view) => {
              if (!pending(view.state).length) return false
              view.dispatch({ effects: clearTyping, selection: view.state.selection })
              return true
            },
          },
          { key: 'Escape', run: closeSearchPanel },
          { key: 'Escape', run: previewDiagram },
          { key: 'Tab', run: indentMore, shift: indentLess },
          ...standardKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            this.reading.reset()
            if (this.composition.active) this.composition.record(update.changes)
            else {
              this.markdown = applyChanges(this.markdown, update.changes)
              this.options.onChange?.(this.markdown, update.changes)
            }
          }
          // The IME commit reports selection after publishing the matching text.
          if (
            (update.selectionSet || update.docChanged) &&
            !this.composition.active &&
            !update.startState.field(imeActive)
          )
            this.options.onSelection?.(selectionInfo(update.state))
        }),
      ],
    })
  }

  get text() {
    return this.composition.active ? this.view.state.doc.toString() : this.markdown
  }
  get selection() {
    return selectionInfo(this.view.state)
  }
  get active() {
    return focusedTable(this.view)?.activeFormats() ?? activeCommands(this.view.state)
  }

  get composing() {
    return this.composition.active || !!focusedTable(this.view)?.composing
  }

  finishComposition() {
    focusedTable(this.view)?.finishComposition()
    this.composition.finish()
  }

  setText(text: string, cursor = 0) {
    this.finishComposition()
    this.reading.reset()
    this.view.setState(this.makeState(text, cursor))
    this.view.scrollDOM.scrollTop = 0
    if (cursor > 0) {
      const anchor = this.view.state.selection.main.head
      this.view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor) })
    }
    this.options.onSelection?.(this.selection)
  }

  snapshot(): EditorSnapshot {
    this.finishComposition()
    const { state, scrollDOM } = this.view
    return {
      state,
      markdown: this.markdown,
      scrollTop: scrollDOM.scrollTop,
      scrollLeft: scrollDOM.scrollLeft,
      scroll: this.view.scrollSnapshot(),
      search: searchPanelState(this.view),
    }
  }

  restore(snapshot: EditorSnapshot) {
    this.finishComposition()
    this.reading.reset()
    const { state, scroll, scrollTop, scrollLeft } = snapshot
    this.markdown = snapshot.markdown
    const effects = []
    if (preview.get(state) !== rendering) effects.push(preview.reconfigure(rendering))
    if (state.facet(editorOptions) !== this.options)
      effects.push(this.settings.reconfigure(configureEditor(this.options, this.phrases)))
    this.view.setState(effects.length ? state.update({ effects }).state : state)
    // A second tab or mode switch can occur before the next measure pass.
    // Seed the immediate position too, then let the anchor refine it.
    this.view.scrollDOM.scrollTop = scrollTop
    this.view.scrollDOM.scrollLeft = scrollLeft
    this.view.dispatch({ effects: scroll })
    restorePanel(this.view, snapshot.search)
    this.options.onSelection?.(this.selection)
  }

  configure(partial: EditorOptions) {
    this.finishComposition()
    const { text, ...options } = partial
    const current = this.options
    const languageChanged = this.locale !== getLocale()
    this.locale = getLocale()
    if (languageChanged) this.phrases = editorPhrases()
    this.options = { ...current, ...options }
    if (text !== undefined) return this.setText(text)
    // Switching to source removes the active cell's native input. Transfer
    // its selection into the Markdown before the browser drops focus, so
    // subsequent typing and history commands still target this document.
    const cell = this.options.source ? focusedTable(this.view)?.sourceSelection() : undefined
    const previousQuery =
      languageChanged && searchPanelOpen(this.view.state) ? getSearchQuery(this.view.state) : null
    const panel = previousQuery ? searchPanelState(this.view) : undefined
    if (previousQuery) closeSearchPanel(this.view)
    const effects = [
      this.settings.reconfigure(configureEditor(this.options, this.phrases)),
      layout.reconfigure(layout.get(this.view.state) === layoutTheme ? [] : layoutTheme),
    ]
    const reading =
      languageChanged || !!current.source !== !!this.options.source
        ? this.reading.capture(this.view, cell)
        : null
    if (!!current.typewriter !== !!this.options.typewriter) {
      effects.push(
        EditorView.scrollIntoView(this.view.state.selection.main.head, {
          y: this.options.typewriter ? 'center' : 'nearest',
        }),
      )
    } else if (reading && !languageChanged) {
      effects.push(reading)
    }
    this.view.dispatch({ effects, selection: cell, userEvent: cell ? 'select.layout' : undefined })
    if (languageChanged && reading) this.view.dispatch({ effects: reading })
    if (cell) this.view.focus()
    if (previousQuery) {
      showSearch(this.view, false)
      this.view.dispatch({ effects: setSearchQuery.of(previousQuery) })
      restorePanel(this.view, panel)
    }
  }

  refreshImage(source?: string, failedOnly = false) {
    refreshVisibleImages(this.view, source, failedOnly)
  }

  /** The URL includes angle brackets when the file name contains spaces.
   * Reference-style images have no independent URL to replace. */
  imageRange(element: Element) {
    const box = element.closest<HTMLElement>('.qy-image')
    if (!box || !this.view.contentDOM.contains(box)) return
    const pos = box.hasAttribute('data-qy-image-offset')
      ? tableImagePosition(box)
      : this.view.posAtDOM(box)
    if (pos == null) return
    const { state } = this.view
    for (let node: SyntaxNode | null = syntaxTree(state).resolve(pos, 1); node; node = node.parent) {
      if (node.name !== 'Image' || node.from !== pos) continue
      const url = node.getChild('URL')
      if (!url) return
      return {
        from: node.from,
        to: node.to,
        urlFrom: url.from,
        urlTo: url.to,
        source: state.sliceDoc(url.from, url.to).replace(/^<(.*)>$/, '$1'),
      }
    }
  }

  inTableRow() {
    const { state } = this.view
    const { from, to } = state.selection.main
    for (let node: SyntaxNode | null = syntaxTree(state).resolve(from, 1); node; node = node.parent) {
      if (node.name === 'TableHeader' || node.name === 'TableRow') return to <= node.to
    }
    return false
  }

  command(action: EditorCommand, value?: string): boolean {
    this.finishComposition()
    if (this.options.onCommand?.(action)) return true
    const view = this.view
    const table = focusedTable(view)
    if (table?.formatCell(action, value)) return true
    if (table && !['find', 'replace', 'findNext', 'findPrevious', 'undo', 'redo'].includes(action))
      table.leave()
    switch (action) {
      case 'undo':
        return undo(view)
      case 'redo':
        return redo(view)
      case 'selectAll':
        return selectAll(view)
      case 'indent':
        return indentMore(view)
      case 'outdent':
        return indentLess(view)
      case 'findNext':
        return findNext(view)
      case 'findPrevious':
        return findPrevious(view)
      case 'find':
        return showSearch(view, false)
      case 'replace':
        return showSearch(view, true)
    }
    if (action === 'mathBlock' && this.inTableRow()) action = 'math'
    const change = format(view.state, action, value)
    if (!change) return false
    view.dispatch(change)
    view.focus()
    return true
  }

  insert(text: string, selectFrom?: number, selectTo?: number) {
    if (this.view.state.readOnly) return
    this.finishComposition()
    focusedTable(this.view)?.leave()
    this.view.dispatch(replaceSelected(this.view.state, text, selectFrom, selectTo))
    this.focus()
  }

  insertImage(prefix: string, markdown: string, suffix: string) {
    if (this.view.state.readOnly) return
    this.finishComposition()
    this.view.dispatch(insertImage(this.view.state, prefix, markdown, suffix))
    this.focus()
  }

  goTo(pos: number, to = pos, target: 'center' | 'start' | 'search' = 'center') {
    this.finishComposition()
    const align = target === 'search' ? 'center' : target
    const clamp = (n: number) => Math.min(this.view.state.doc.length, Math.max(n, 0))
    const anchor = pos === to ? safeCaret(this.view.state.doc, clamp(pos)) : clamp(pos)
    this.view.dispatch({
      selection: { anchor, head: pos === to ? anchor : clamp(to) },
      userEvent:
        target === 'search' ? 'select.search.folder' : align === 'start' ? 'select.outline' : undefined,
      effects: EditorView.scrollIntoView(anchor, { y: align, yMargin: align === 'start' ? 28 : 0 }),
    })
    if (align === 'start' && this.view.state.field(structure, false)) settleJump(this.view, anchor, 28)
    this.focus()
  }

  focus() {
    const { state } = this.view
    const { head, empty } = state.selection.main
    if (empty) {
      // A document consisting only of a table or display formula has
      // no editable browser node. Give a keyboard focus request a real
      // insertion point before an IME or native key event is delivered.
      const blocks = state.field(blockDecorations).iter(head)
      if (
        blocks.value &&
        blocks.from <= head &&
        !(head === blocks.to && blocks.value.spec.inclusiveEnd === false)
      ) {
        let anchor = head
        // Properties can be followed directly by a table or diagram.
        if (head > 1 && head === metadataEnd(state) + 1) {
          while (blocks.value && blocks.from === anchor && blocks.to < state.doc.length) {
            anchor = blocks.to + 1
            blocks.next()
          }
        }
        this.view.dispatch({ selection: { anchor } })
      }
    }
    this.view.focus()
  }
  destroy() {
    this.composition.destroy()
    this.view.destroy()
  }
}

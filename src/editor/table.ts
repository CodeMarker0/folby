import { getLocale, t } from '../i18n'
import { isolateHistory, redo, undo } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { EditorState, StateEffect } from '@codemirror/state'
import { WidgetType, type EditorView } from '@codemirror/view'
import { CodeXml, Columns2, Rows2, TextAlignCenter, TextAlignEnd, TextAlignStart, Trash2 } from 'lucide'
import { iconButton } from './dom'
import { activeCommands, format } from './commands'
import { clearTyping, isStyle, lastPair, pending, typing } from './typing'
import { Preedit } from './composition'
import { isPreedit } from '../keyboard'
import { editorShortcut } from './shortcuts'
import { markdownSupport } from './language'
import { type referenceContext, references } from './references'
import { searchPreview, showSearch } from './search'
import {
  changedReferences,
  cellCaret,
  clearTablePreviews,
  followCellReference,
  markCell,
  showCell,
} from './table-preview'
import { editorOptions, type EditorCommand } from './types'
import {
  type Axis,
  type Cell,
  type Model,
  escapeCell,
  moveTablePart,
  movedIndex,
  parseRow,
  parseTable,
} from './table-model'
import { installTableMoves, animateTableMove } from './table-move'
import { fitColumns } from './table-layout'
import { dragPicture } from './image-move'
import './table-preview.css'
export { parseRow, parseTable, escapeCell } from './table-model'

type Alignment = 'left' | 'center' | 'right'
type CellFocus = { row: number; column: number; selection?: [number, number] }

// Reuse a marker rather than retaining the input element or its text in history.
export const cellEdit = StateEffect.define<null>().of(null)

// A resize replaces the widget, so its native input and selection cannot
// survive undo or redo without an explicit handoff to the new widget.
export const tableFocus = StateEffect.define<{
  from: number
  after?: number
  target?: CellFocus
  previous?: CellFocus
}>()

function align(cell: Cell | undefined): Alignment {
  return !cell?.text.endsWith(':') ? 'left' : cell.text.startsWith(':') ? 'center' : 'right'
}

class TableView {
  private table = document.createElement('table')
  private dependencies = new Map<HTMLTableCellElement, ReturnType<typeof showCell>>()
  private model: Model
  private row = 0
  private column = 0
  private active?: HTMLTextAreaElement
  private formatted?: EditorState
  private observer?: ResizeObserver
  private inputSpan?: Cell
  private applyingInput = false
  private layoutPending = false
  private preedit?: Preedit
  private moving?: { axis: Axis; from: number; to: number; insert: string }

  get composing() {
    return !!this.preedit
  }

  sourceSelection() {
    const field = this.active
    const cell = this.inputSpan
    if (!field || !cell) return { anchor: this.from }
    const offset = (pos: number | null) =>
      this.from + Math.min(cell.to, cell.from + escapeCell(field.value.slice(0, pos ?? 0)).length)
    const start = offset(field.selectionStart)
    const end = offset(field.selectionEnd)
    return field.selectionDirection === 'backward'
      ? { anchor: end, head: start }
      : { anchor: start, head: end }
  }

  finishComposition() {
    if (!this.preedit || !this.active) return
    const { selectionStart, selectionEnd } = this.active
    this.active.blur()
    if (this.root.isConnected && !this.view.state.readOnly) {
      this.focus(this.row, this.column)
      this.active?.setSelectionRange(selectionStart, selectionEnd)
    }
  }

  constructor(
    private root: HTMLElement,
    private view: EditorView,
    private from: number,
    private source: string,
    private metadataEnd: number,
  ) {
    this.model = parseTable(source)
    root.className = 'qy-table'
    root.dataset.qyTable = String(from)
    const toolbar = document.createElement('div')
    toolbar.className = 'qy-table-tools'
    if (!view.state.readOnly) {
      toolbar.append(
        iconButton(Rows2, t('在下方插入行'), () => this.resize('row', true)),
        iconButton(Columns2, t('在右侧插入列'), () => this.resize('column', true)),
        iconButton(TextAlignStart, t('左对齐'), () => this.align('left')),
        iconButton(TextAlignCenter, t('居中'), () => this.align('center')),
        iconButton(TextAlignEnd, t('右对齐'), () => this.align('right')),
        iconButton(Trash2, t('删除当前行'), () => this.resize('row', false)),
        iconButton(Trash2, t('删除当前列'), () => this.resize('column', false)),
      )
      toolbar.children[5].append(t('行'))
      toolbar.children[6].append(t('列'))
    }
    toolbar.append(iconButton(CodeXml, t('编辑表格源码'), () => this.exit(this.from + 1)))
    const scroll = document.createElement('div')
    scroll.className = 'qy-table-scroll'
    scroll.append(this.table)
    root.append(toolbar, scroll)
    this.model.rows.forEach((cells, r) => {
      const row = this.table.insertRow()
      for (let c = 0; c < this.model.width; c++) {
        const el = document.createElement(r ? 'td' : 'th')
        el.style.textAlign = align(this.model.separator[c])
        row.append(el)
        this.preview(el, cells[c])
        if (!view.state.readOnly) {
          el.onmousedown = (event) => {
            if (event.button !== 0 || event.target === this.active || followCellReference(event)) return
            event.preventDefault()
            const r = (el.parentElement as HTMLTableRowElement).rowIndex
            const c = el.cellIndex
            const box =
              event.target instanceof Element &&
              event.target.closest<HTMLElement>('[data-qy-image-offset]')
            const source = this.model.rows[r][c]?.text
            const offset = (pos: number) => source.slice(0, pos).replace(/\\\|/g, '|').length
            if (box) return this.editImage(el, box)
            const math =
              event.target instanceof Element && event.target.closest<HTMLElement>('[data-math-from]')
            if (math && source) {
              this.focus(r, c, [
                offset(Number(math.dataset.mathFrom)),
                offset(Number(math.dataset.mathTo)),
              ])
              return
            }
            if (
              source &&
              (el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) * 2 ||
                el.querySelector('.qy-image,.qy-math'))
            ) {
              const pos = cellCaret(el, event, source) ?? offset(source.length)
              this.focus(r, c, [pos, pos])
              return
            }
            this.focus(r, c)
          }
        }
      }
    })
    fitColumns(this.table)
    if (!view.state.readOnly) {
      installTableMoves(view, root, this.table, (axis, a, b) => this.move(axis, a, b))
      this.table.onpointerdown = (event) => {
        if (!(event.target instanceof Element)) return
        const box = event.target.closest<HTMLElement>('[data-qy-image-offset]')
        const cell = box?.closest<HTMLTableCellElement>('td, th')
        if (!box || !cell) return
        const start = Number(box.dataset.qyImageOffset)
        const from = this.imagePosition(cell, start)
        if (from === undefined) return
        dragPicture(view, event, box, from, () => this.editImage(cell, box))
      }
    }
    this.updateTools()
  }

  private editImage(el: HTMLTableCellElement, box: HTMLElement) {
    if (!el.isConnected) return
    const row = (el.parentElement as HTMLTableRowElement).rowIndex
    const source = this.model.rows[row][el.cellIndex].text
    const start = Number(box.dataset.qyImageOffset)
    const offset = (pos: number) => source.slice(0, pos).replace(/\\\|/g, '|').length
    this.focus(row, el.cellIndex, [offset(start), offset(start + Number(box.dataset.qyImageLength))])
  }

  private preview(el: HTMLTableCellElement, cell?: Cell) {
    const dependencies = showCell(
      el,
      this.view,
      this.from + (cell?.from ?? 0),
      cell?.text ?? '',
      this.metadataEnd,
    )
    if (dependencies.length) this.dependencies.set(el, dependencies)
    else this.dependencies.delete(el)
  }

  highlight(from: number, to: number) {
    const { doc } = this.view.state
    const line = doc.lineAt(from).number - doc.lineAt(this.from).number
    const row = line > 0 ? line - 1 : 0
    const cells = line === 1 ? this.model.separator : this.model.rows[row]
    if (!cells?.length) return
    const column = cells.findIndex((c) => this.from + c.to > from)
    const index = column < 0 ? cells.length - 1 : column
    const cell = cells[index]
    const el = this.table.rows[row].cells[index]
    const base = this.from + cell.from
    const restore = line === 1 ? undefined : markCell(el, cell.text, from - base, to - base)
    el.classList.add('qy-search-cell')
    const root = this.root
    root.classList.add('qy-search-table')
    return {
      target: el.querySelector<HTMLElement>('.cm-searchMatch-selected') ?? el,
      edit: (text?: string) => {
        if (
          !this.root.isConnected ||
          this.view.state.readOnly ||
          line === 1 ||
          from < base ||
          to > this.from + cell.to
        )
          return false
        this.focus(row, index)
        const field = this.active!
        if (text === undefined) {
          this.preedit = new Preedit(field.value, field.selectionStart!, field.selectionEnd!)
          return true
        }
        field.setRangeText(text, field.selectionStart!, field.selectionEnd!, 'end')
        field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true }))
        return true
      },
      clear() {
        root.classList.remove('qy-search-table')
        el.classList.remove('qy-search-cell')
        restore?.()
      },
    }
  }

  imagePosition(el: HTMLTableCellElement, offset: number) {
    const row = (el.parentElement as HTMLTableRowElement).rowIndex
    const cell = this.model.rows[row]?.[el.cellIndex]
    if (cell && Number.isSafeInteger(offset) && offset >= 0 && offset < cell.text.length)
      return this.from + cell.from + offset
  }

  private refreshReferences() {
    if (!this.dependencies.size) return
    const definitions = references(this.view.state, this.metadataEnd)
    for (const [el, dependencies] of this.dependencies) {
      if (!changedReferences(dependencies, definitions)) continue
      this.layoutPending = true
      const row = (el.parentElement as HTMLTableRowElement).rowIndex
      this.preview(el, this.model.rows[row][el.cellIndex])
    }
  }

  private fitColumnsIfReady() {
    if (!this.layoutPending || this.active) return
    this.layoutPending = false
    fitColumns(this.table)
  }

  private updateTools() {
    const buttons = this.root.querySelectorAll<HTMLButtonElement>('.qy-table-tools button')
    if (buttons.length < 8) return
    buttons[5].disabled = this.row === 0
    buttons[6].disabled = this.model.width <= 1
    const current = align(this.model.separator[this.column])
    ;['left', 'center', 'right'].forEach((value, i) =>
      buttons[i + 2].setAttribute('aria-pressed', String(value === current)),
    )
  }

  // The parsed cell omits Markdown padding. During a live edit leading
  // and trailing spaces are still part of the field. Reconstruct its exact
  // span across undo/redo, even if only whitespace changed.
  private syncInput(source: string, cell?: Cell) {
    const field = this.active
    if (!field || this.applyingInput) return
    const span = this.inputSpan
    if (span && cell) {
      const tail = this.source.slice(span.to)
      const to = source.length - tail.length
      if (
        to >= span.from &&
        source.startsWith(this.source.slice(0, span.from)) &&
        source.endsWith(tail)
      ) {
        const text = source.slice(span.from, to)
        if (text.trim() === cell.text) cell = { from: span.from, to, text }
      } else {
        // Changing alignment or a preceding cell can shift this exact
        // span without changing the text the user is still editing.
        const previous = this.model.rows[this.row]?.[this.column]
        if (previous && previous.text === cell.text) {
          const shift = cell.from - previous.from
          const from = span.from + shift,
            end = span.to + shift
          if (source.slice(from, end) === span.text) cell = { from, to: end, text: span.text }
        }
      }
    }
    this.inputSpan = cell
    const value = (cell?.text ?? '').replace(/\\\|/g, '|')
    if (field.value !== value) {
      this.formatted = undefined
      field.value = value
      this.fit()
    }
  }

  update(from: number, source: string, metadataEnd: number) {
    this.metadataEnd = metadataEnd
    if (source === this.source) {
      this.from = from
      this.root.dataset.qyTable = String(from)
      this.refreshReferences()
      this.fitColumnsIfReady()
      return true
    }
    const next = parseTable(source)
    if (next.width !== this.model.width || next.rows.length !== this.model.rows.length) return false
    this.syncInput(source, next.rows[this.row]?.[this.column])
    this.from = from
    this.source = source
    this.root.dataset.qyTable = String(from)
    // Reuse already decoded images and rendered math during a pure move.
    if (this.moving?.insert === source) {
      const { axis, from, to } = this.moving
      const shift = (items: HTMLCollectionOf<HTMLElement>) => {
        const target = items[to]
        target.parentElement!.insertBefore(items[from], from < to ? target.nextSibling : target)
      }
      if (axis === 'row') shift(this.table.rows)
      else for (const row of this.table.rows) shift(row.cells)
    } else {
      this.layoutPending = true
      for (let r = 0; r < next.rows.length; r++) {
        for (let c = 0; c < next.width; c++) {
          const el = this.table.rows[r].cells[c]
          el.style.textAlign = align(next.separator[c])
          const text = next.rows[r][c]?.text ?? ''
          if (text === this.model.rows[r][c]?.text) continue
          if (!this.active || r !== this.row || c !== this.column) this.preview(el, next.rows[r][c])
        }
      }
    }
    this.model = next
    this.refreshReferences()
    this.fitColumnsIfReady()
    this.updateTools()
    return true
  }

  private commit(from: number, to: number, insert: string, userEvent = 'input.table') {
    if (!this.root.isConnected || this.view.state.readOnly) return
    this.view.dispatch({
      changes: { from: this.from + from, to: this.from + to, insert },
      userEvent,
      annotations: userEvent === 'delete.selection' ? isolateHistory.of('full') : undefined,
      effects: cellEdit,
    })
  }

  private cells() {
    const pad = (row: Cell[]) => Array.from({ length: this.model.width }, (_, i) => row[i]?.text ?? '')
    const cells = this.model.rows.map(pad)
    cells.splice(
      1,
      0,
      pad(this.model.separator).map((text) => text || '---'),
    )
    return cells
  }

  private replace(cells: string[][], row: number, column: number) {
    if (!this.root.isConnected || this.view.state.readOnly) return
    const next = cells.map((line) => '| ' + line.join(' | ') + ' |').join('\n')
    const field = this.active
    const previous: CellFocus = { row: this.row, column: this.column }
    if (field) previous.selection = [field.selectionStart ?? 0, field.selectionEnd ?? 0]
    this.view.dispatch({
      changes: { from: this.from, to: this.from + this.source.length, insert: next },
      effects: tableFocus.of({ from: this.from, previous, target: { row, column } }),
      annotations: isolateHistory.of('full'),
      userEvent: 'input.table',
    })
  }

  private move(axis: Axis, from: number, to: number) {
    if (!this.root.isConnected || this.view.state.readOnly || this.composing) return
    const insert = moveTablePart(this.source, axis, from, to)
    if (insert === this.source) return
    const field = this.active
    const previous: CellFocus = { row: this.row, column: this.column }
    if (field) previous.selection = [field.selectionStart, field.selectionEnd]
    const target = { ...previous, [axis]: movedIndex(previous[axis], from, to) }
    const tr = this.view.state.update({
      changes: { from: this.from, to: this.from + this.source.length, insert },
      effects: field ? tableFocus.of({ from: this.from, previous, target }) : cellEdit,
      annotations: isolateHistory.of('full'),
      userEvent: 'move.table',
    })
    let node = syntaxTree(tr.state).resolve(this.from, 1)
    while (node.parent && node.name !== 'Table') node = node.parent
    if (node.name !== 'Table' || node.from !== this.from || node.to !== this.from + insert.length) return
    const animate = animateTableMove(this.table, axis, from, to)
    if (!field) this.moving = { axis, from, to, insert }
    try {
      this.view.dispatch(tr)
    } finally {
      this.moving = undefined
    }
    if (!field) {
      this.row = target.row
      this.column = target.column
      this.updateTools()
      if (!this.root.contains(document.activeElement)) this.view.focus()
    }
    animate?.()
  }

  private resize(axis: Axis, add: boolean, nextColumn = this.column) {
    this.finishComposition()
    const cells = this.cells()
    if (axis === 'row') {
      if (add) cells.splice(this.row + 2, 0, Array(this.model.width).fill(''))
      else if (this.row > 0) cells.splice(this.row + 1, 1)
      this.replace(cells, Math.min(cells.length - 2, this.row + (add ? 1 : 0)), nextColumn)
    } else {
      cells.forEach((line, i) => {
        if (add) line.splice(this.column + 1, 0, i === 1 ? '---' : '')
        else if (this.model.width > 1) line.splice(this.column, 1)
      })
      this.replace(cells, this.row, Math.min(cells[0].length - 1, this.column + (add ? 1 : 0)))
    }
  }

  private align(value: Alignment) {
    this.finishComposition()
    const text = { left: ':---', center: ':---:', right: '---:' }[value]
    const separator = this.model.separator[this.column]
    if (separator) this.commit(separator.from, separator.to, text)
    else {
      const cells = this.cells()
      cells[1][this.column] = text
      this.replace(cells, this.row, this.column)
    }
  }

  private exit(pos: number) {
    this.active?.blur()
    const end = this.view.state.doc.length
    this.view.dispatch({
      changes: pos > end && !this.view.state.readOnly ? { from: end, insert: '\n' } : undefined,
      selection: { anchor: Math.max(0, Math.min(pos, end + (this.view.state.readOnly ? 0 : 1))) },
      scrollIntoView: true,
    })
    this.view.focus()
  }

  leave(escape = false) {
    const { doc } = this.view.state
    const end = this.from + this.source.length
    // Leaving an unmodified final table must not mark the file dirty.
    if (escape && end === doc.length) return this.exit(this.from > 0 ? this.from - 1 : end)
    const next = end + 1
    // Preserve the GFM separator when a second empty line is available.
    // An Enter-created table already reserved this space in its undo group.
    const gap = next < doc.length && !doc.lineAt(next).length && !doc.lineAt(next + 1).length
    this.exit(gap ? next + 1 : next)
  }

  // A native picker can blur a cell. Never fall back to the outer caret.
  captureInsertion() {
    const field = this.active
    if (!field || this.preedit) return
    const { row, column } = this
    const from = field.selectionStart ?? 0
    const to = field.selectionEnd ?? from
    const valid = () =>
      this.root.isConnected &&
      !this.view.state.readOnly &&
      this.row === row &&
      this.column === column &&
      (this.active === field
        ? field.selectionStart === from && field.selectionEnd === to
        : !this.active && this.view.root.activeElement === document.body)
    return {
      valid,
      text: field.value.slice(from, to),
      insert: (markdown: string) => {
        if (!valid()) return
        if (!this.active) this.focus(row, column, [from, to])
        const input = this.active!
        input.setRangeText(markdown, from, to, 'end')
        input.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }))
        input.blur()
        // The cell now shows a preview and no longer owns a native input.
        // Keep the inserted picture keyboard accessible until focus moves.
        const offset = escapeCell(input.value.slice(0, from)).trimStart().length
        const box = this.table.rows[row].cells[column].querySelector<HTMLElement>(
          '[data-qy-image-offset="' + offset + '"]',
        )
        if (!box || !box.isConnected) return
        box.tabIndex = -1
        box.onblur = () => {
          box.onkeydown = box.onblur = null
          box.removeAttribute('tabindex')
        }
        box.onkeydown = (event) => {
          if (isPreedit(event)) return
          if (event.key !== 'Backspace' && event.key !== 'Delete') return this.key(event)
          event.preventDefault()
          event.stopPropagation()
          const start = this.model.rows[row][column].from + offset
          this.commit(start, start + Number(box.dataset.qyImageLength), '', 'delete.selection')
        }
        box.focus({ preventScroll: true })
      },
    }
  }

  private cellState(field: HTMLTextAreaElement) {
    const state = this.formatted
    const { selectionStart: anchor, selectionEnd: head } = field
    if (state && state.doc.toString() === field.value) {
      if (state.selection.main.from === anchor && state.selection.main.to === head) return state
      return (this.formatted = state.update({ selection: { anchor, head } }).state)
    }
    return (this.formatted = EditorState.create({
      doc: field.value,
      selection: { anchor, head },
      extensions: [markdownSupport, typing],
    }))
  }

  activeFormats() {
    const active = new Set<EditorCommand>(['table'])
    const field = this.active
    if (field && !this.preedit && (this.formatted || /[*_~=<`$[]/.test(field.value))) {
      for (const mark of activeCommands(this.cellState(field))) {
        if (isStyle(mark) || mark === 'link' || mark === 'code' || mark === 'math') active.add(mark)
      }
    }
    return active
  }

  private updateFormat() {
    this.view.state.facet(editorOptions).onCellFormat?.()
  }

  // The textarea owns native input. Replay a simple insertion or backspace
  // through the same formatting rules after any IME composition has finished.
  private styleCellInput(field: HTMLTextAreaElement) {
    const state = this.formatted
    this.formatted = undefined
    if (!state || (!pending(state).length && !state.field(lastPair))) return
    const { head, empty } = state.selection.main
    const end = field.selectionStart
    if (
      !empty ||
      end !== field.selectionEnd ||
      end === head ||
      end - head !== field.value.length - state.doc.length
    )
      return
    const from = Math.min(head, end)
    const insert = field.value.slice(from, end)
    if (
      state.sliceDoc(0, from) !== field.value.slice(0, from) ||
      state.sliceDoc(head) !== field.value.slice(end)
    )
      return
    const next = state.update({
      changes: { from, to: head, insert },
      selection: { anchor: end },
      userEvent: end > head ? 'input.type' : 'delete.backward',
    }).state
    this.formatted = next
    if (field.value !== next.doc.toString()) {
      field.value = next.doc.toString()
      field.setSelectionRange(next.selection.main.head, next.selection.main.head)
      this.fit()
    }
  }

  formatCell(action: EditorCommand, value?: string) {
    const field = this.active
    if (!field || this.view.state.readOnly) return false
    if (action === 'mathBlock') action = 'math'
    if (!['bold', 'italic', 'strike', 'highlight', 'underline', 'code', 'link', 'math'].includes(action))
      return false
    const state = this.cellState(field)
    const change = format(state, action, value)
    if (!change) return false
    const next = (this.formatted = state.update(change).state)
    if (next.doc !== state.doc) {
      field.value = next.doc.toString()
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    field.setSelectionRange(next.selection.main.from, next.selection.main.to)
    this.updateFormat()
    return true
  }

  private key(event: KeyboardEvent) {
    if (isPreedit(event) || this.preedit) return
    const action = editorShortcut(event)
    const step = event.shiftKey ? -1 : 1
    const columns = this.model.width
    if (
      event.altKey &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      /^Arrow(Up|Down|Left|Right)$/.test(event.key)
    ) {
      const axis = event.key === 'ArrowUp' || event.key === 'ArrowDown' ? 'row' : 'column'
      this.move(
        axis,
        this[axis],
        this[axis] + (event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1),
      )
    } else if (event.key === 'Escape') {
      this.leave(true)
    } else if (event.key === 'Tab' || event.key === 'Enter') {
      const index = this.row * columns + this.column + step * (event.key === 'Tab' ? 1 : columns)
      if (index < 0) this.exit(this.from - 1)
      else if (index >= columns * this.model.rows.length) {
        this.resize('row', true, index % columns)
      } else this.focus(Math.floor(index / columns), index % columns)
    } else if (action === 'redo') redo(this.view)
    else if (action === 'undo') undo(this.view)
    else if (action === 'find' || action === 'replace') showSearch(this.view, action === 'replace')
    else if (!action || !this.formatCell(action)) return
    event.stopPropagation()
    event.preventDefault()
  }

  // WebKit versions without field-sizing still need to reflow after a
  // width change, an undo, or a native IME candidate update.
  private fit() {
    const field = this.active
    if (!field || !this.observer) return
    field.style.height = '0px'
    field.style.height = field.scrollHeight + 'px'
  }

  disconnect() {
    this.observer?.disconnect()
    this.observer = undefined
  }

  focus(r: number, c: number, selection?: [number, number]) {
    this.active?.blur()
    const { state } = this.view
    if (state.field(searchPreview, false)) {
      const { from, to } = state.selection.main
      const cell = this.model.rows[r]?.[c]
      if (
        state.field(searchPreview) === 'match' &&
        cell &&
        from >= this.from + cell.from &&
        to <= this.from + cell.to
      ) {
        const index = (n: number) =>
          cell.text.slice(0, n - this.from - cell.from).replace(/\\\|/g, '|').length
        selection ??= [index(from), index(to)]
      }
      this.view.dispatch({
        selection: { anchor: state.doc.lineAt(this.from).from },
        userEvent: 'select.table',
      })
    }
    this.row = r
    this.column = c
    const el = this.table.rows[r].cells[c]
    const field = document.createElement('textarea')
    field.rows = 1
    field.wrap = 'soft'
    field.setAttribute('aria-label', t('表格第 {row} 行，第 {column} 列', { row: r + 1, column: c + 1 }))
    field.autocomplete = 'off'
    field.value = (this.model.rows[r][c]?.text ?? '').replace(/\\\|/g, '|')
    // Parsing trims Markdown table padding. During an edit, keep the exact
    // last inserted span, including spaces and the escape spacer after a
    // trailing backslash. Otherwise every space typed can grow the padding.
    this.inputSpan = this.model.rows[r][c]
    const change = (native = false) => {
      if (this.active !== field) return
      this.styleCellInput(field)
      const text = escapeCell(field.value)
      const current = this.inputSpan
      this.applyingInput = true
      try {
        if (current) {
          const beforePipe = this.source[current.to] === '|'
          const spacer = beforePipe && (text.match(/\\+$/)?.[0].length ?? 0) % 2 ? ' ' : ''
          const insert = text + spacer
          if (insert !== current.text) {
            this.commit(current.from, current.to, insert, native ? 'input.table' : 'input.type')
            this.inputSpan = { from: current.from, to: current.from + insert.length, text: insert }
          }
        } else if (text) {
          // GFM pads short rows visually. Materialize just the missing
          // cells, without rebuilding the widget or selecting what the IME
          // just committed. The next character must append, not replace.
          const { doc } = this.view.state
          const line = doc.line(doc.lineAt(this.from).number + r + (r ? 1 : 0))
          const offset = line.to - this.from
          const count = this.model.rows[r].length
          const lastBar = parseRow(line.text + ' x |', 0).length === count + 1
          const prefix = (lastBar ? '' : ' |') + '  |'.repeat(c - count) + ' '
          const from = offset + prefix.length
          this.commit(offset, offset, prefix + text + ' |', native ? 'input.table' : 'input.type')
          this.inputSpan = { from, to: from + text.length, text }
        }
      } finally {
        this.applyingInput = false
      }
    }
    const finish = (event?: CompositionEvent) => {
      const edit = this.preedit
      if (!edit || this.active !== field) return
      this.preedit = undefined
      delete field.dataset.qyPreedit
      if (event) edit.end(event)
      if (edit.shouldRestore(field.value)) {
        field.value = edit.original
        field.setSelectionRange(edit.from, edit.to)
      } else if (field.value !== edit.original) change(true)
      this.fit()
    }
    const begin = () => {
      field.dataset.qyPreedit = ''
      this.preedit ??= new Preedit(field.value, field.selectionStart ?? 0, field.selectionEnd ?? 0)
    }
    field.addEventListener('compositionstart', begin)
    field.addEventListener('beforeinput', (event) => {
      if (event.inputType === 'deleteByComposition') begin()
      this.preedit?.input(event)
    })
    field.addEventListener('compositionend', finish)
    field.oninput = (event) => {
      const input = event as InputEvent
      this.fit()
      if (input.isComposing) return
      // Soft wraps are visual. A physical newline would split the GFM row.
      if (field.value.includes('\n')) {
        const { selectionStart, selectionEnd, selectionDirection } = field
        field.value = field.value.replaceAll('\n', ' ')
        field.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
        this.fit()
      }
      // With an IME Process key down Chromium can report the final cleared
      // candidate as a non-composing deletion before compositionend. Only
      // wait if beforeinput identified it as clearing the preedit. A real
      // Backspace or cut must still be committed.
      if (input.inputType === 'deleteContentBackward' && this.preedit?.clearingCandidate) return
      if (this.preedit) finish()
      else change(input.inputType === 'insertFromPaste')
    }
    field.onkeydown = (event) => this.key(event)
    field.onselectionchange = () => {
      if (!this.preedit && this.active === field) this.updateFormat()
    }
    field.onblur = () => {
      if (this.active !== field) return
      finish()
      this.disconnect()
      this.active = undefined
      this.formatted = undefined
      this.updateFormat()
      this.inputSpan = undefined
      this.preview(el, this.model.rows[r]?.[c])
      this.fitColumnsIfReady()
      this.view.requestMeasure()
    }
    this.dependencies.delete(el)
    clearTablePreviews(el)
    el.replaceChildren(field)
    this.active = field
    if (pending(state).length) this.view.dispatch({ effects: clearTyping })
    if (!CSS.supports('field-sizing', 'content')) {
      let width = 0
      this.observer = new ResizeObserver(([entry]) => {
        if (this.active !== field || entry.contentRect.width === width) return
        width = entry.contentRect.width
        this.fit()
        this.view.requestMeasure()
      })
      this.observer.observe(field)
      this.fit()
    }
    field.focus({ preventScroll: true })
    if (selection) field.setSelectionRange(...selection)
    else field.select()
    this.updateFormat()
    if (field.clientHeight < this.view.scrollDOM.clientHeight)
      field.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    this.view.requestMeasure()
    this.updateTools()
  }
}

const tables = new WeakMap<HTMLElement, TableView>()

export function highlightTableMatch(root: HTMLElement, from: number, to: number) {
  return tables.get(root)?.highlight(from, to)
}

export function focusTableCell(
  view: EditorView,
  from: number,
  row: number,
  column: number,
  selection?: [number, number],
) {
  const el = view.dom.querySelector<HTMLElement>('[data-qy-table="' + from + '"]')
  if (!el?.isConnected || view.state.readOnly) return false
  const table = tables.get(el)
  if (!table) return false
  table.focus(row, column, selection)
  return true
}

export function tableImagePosition(box: HTMLElement) {
  const cell = box.closest<HTMLTableCellElement>('td, th')
  const root = cell?.closest<HTMLElement>('[data-qy-table]')
  if (cell && root) return tables.get(root)?.imagePosition(cell, Number(box.dataset.qyImageOffset))
}

export function focusedTable(view: EditorView) {
  const el = view.root.activeElement
  if (!(el instanceof HTMLTextAreaElement) || !view.dom.contains(el)) return
  const root = el.closest<HTMLElement>('[data-qy-table]')
  return root ? tables.get(root) : undefined
}

export class TableWidget extends WidgetType {
  readonly locale = getLocale()
  constructor(
    readonly source: string,
    readonly from: number,
    readonly readOnly: boolean,
    readonly metadataEnd = 0,
    // Only potential references depend on syntax outside the table.
    readonly context?: ReturnType<typeof referenceContext>,
    private readonly measuredHeight?: number,
  ) {
    super()
  }
  get estimatedHeight() {
    // Exclude the Markdown separator row. Use the default row height
    // until the table is close enough to measure its wrapped cells.
    return this.measuredHeight ?? (this.source.split('\n').length - 1) * 42
  }
  ignoreEvent(event: Event) {
    if (event.type === 'paste' && (event as ClipboardEvent).clipboardData?.files.length) return false
    return !followCellReference(event)
  }
  eq(other: this) {
    return (
      this.locale === other.locale &&
      this.source === other.source &&
      this.from === other.from &&
      this.context === other.context &&
      this.metadataEnd === other.metadataEnd &&
      this.readOnly === other.readOnly
    )
  }
  updateDOM(dom: HTMLElement, view: EditorView, old: this) {
    return (
      old.locale === this.locale &&
      old.readOnly === view.state.readOnly &&
      !!tables.get(dom)?.update(this.from, this.source, this.metadataEnd)
    )
  }
  destroy(dom: HTMLElement) {
    tables.get(dom)?.disconnect()
    clearTablePreviews(dom)
    tables.delete(dom)
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('div')
    tables.set(dom, new TableView(dom, view, this.from, this.source, this.metadataEnd))
    return dom
  }
}

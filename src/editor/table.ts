import { getLocale, t } from '../i18n'
import { redo, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { WidgetType, type EditorView } from '@codemirror/view'
import { parser, GFM } from '@lezer/markdown'
import { CodeXml, Columns2, Rows2, TextAlignCenter, TextAlignEnd, TextAlignStart, Trash2 } from 'lucide'
import { iconButton } from './dom'
import { format } from './commands'
import { Preedit } from './composition'
import { isPreedit } from '../keyboard'
import { editorShortcut } from './shortcuts'
import { extras, markdownSupport } from './language'
import { showSearch } from './search'
import type { EditorCommand } from './types'

type Cell = { from: number; to: number; text: string }
type Model = { rows: Cell[][]; separator: Cell[]; width: number }
type Alignment = 'left' | 'center' | 'right'

// Keep exact offsets for in-place edits, including empty cells. Parsing by
// split('|') would corrupt escaped pipes, padding, and optional outer bars.
function parseRow(line: string, offset: number): Cell[] {
  const bounds = [-1]
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++
    else if (line[i] === '|') bounds.push(i)
  }
  bounds.push(line.length)
  if (bounds.length > 2 && !line.slice(0, bounds[1]).trim()) bounds.shift()
  if (bounds.length > 2 && !line.slice(bounds.at(-2)! + 1).trim()) bounds.pop()
  return bounds.slice(1).map((right, i) => {
    const left = bounds[i] + 1
    const raw = line.slice(left, right)
    const text = raw.trim()
    const from = offset + left + (text ? raw.indexOf(text) : Math.floor(raw.length / 2))
    return { text, from, to: from + text.length }
  })
}

export function parseTable(source: string): Model {
  let offset = 0
  const rows = source.split('\n').map((line) => {
    const cells = parseRow(line, offset)
    offset += line.length + 1
    return cells
  })
  const [separator] = rows.splice(1, 1)
  const width = rows.reduce((n, cells) => Math.max(n, cells.length), separator.length)
  return { rows, separator, width }
}

function align(cell: Cell | undefined): Alignment {
  return !cell?.text.endsWith(':') ? 'left' : cell.text.startsWith(':') ? 'center' : 'right'
}

export function escapeCell(text: string) {
  let result = '',
    escaped = false
  for (const ch of text.replace(/\r?\n/g, ' ')) {
    if (ch === '|' && !escaped) result += '\\'
    result += ch
    escaped = ch === '\\' && !escaped
  }
  return result
}

const inline = parser.configure([GFM, extras])
const marks = new Map<string, [string, number, number]>([
  ['StrongEmphasis', ['strong', 2, 2]],
  ['Emphasis', ['em', 1, 1]],
  ['InlineCode', ['code', 1, 1]],
  ['Underline', ['u', 3, 4]],
  ['Strikethrough', ['s', 2, 2]],
  ['Highlight', ['mark', 2, 2]],
])

// A cell is never inserted as HTML, even if the Markdown contains HTML.
function showCell(el: HTMLElement, text: string) {
  el.replaceChildren()
  text = text.replace(/\\\|/g, '|')
  let index = 0
  for (const span of inline.parseInline(text, 0)) {
    const mark = marks.get(inline.nodeSet.types[span.type].name)
    if (!mark) continue
    const [tag, start, end] = mark
    const child = document.createElement(tag)
    child.textContent = text.slice(span.from + start, span.to - end)
    el.append(text.slice(index, span.from), child)
    index = span.to
  }
  el.append(text.slice(index))
}

class TableView {
  private table = document.createElement('table')
  private model: Model
  private row = 0
  private column = 0
  private active?: HTMLInputElement
  private preedit?: Preedit

  get composing() {
    return !!this.preedit
  }

  sourceSelection() {
    const field = this.active
    const cell = this.model.rows[this.row]?.[this.column]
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
    this.table.style.minWidth = this.model.width * 6.5 + 'em'
    scroll.append(this.table)
    root.append(toolbar, scroll)
    this.model.rows.forEach((cells, r) => {
      const row = this.table.insertRow()
      for (let c = 0; c < this.model.width; c++) {
        const el = document.createElement(r ? 'td' : 'th')
        el.style.textAlign = align(this.model.separator[c])
        row.append(el)
        showCell(el, cells[c]?.text ?? '')
        if (!view.state.readOnly) {
          el.onmousedown = (event) => {
            if (event.button !== 0 || event.target === this.active) return
            event.preventDefault()
            this.focus(r, c)
          }
        }
      }
    })
    this.updateTools()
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

  update(from: number, source: string) {
    if (source === this.source) {
      this.from = from
      this.root.dataset.qyTable = String(from)
      return true
    }
    const next = parseTable(source)
    if (next.width !== this.model.width || next.rows.length !== this.model.rows.length) return false
    this.from = from
    this.source = source
    this.root.dataset.qyTable = String(from)
    for (let r = 0; r < next.rows.length; r++) {
      for (let c = 0; c < next.width; c++) {
        const el = this.table.rows[r].cells[c]
        el.style.textAlign = align(next.separator[c])
        const text = next.rows[r][c]?.text ?? ''
        if (text === this.model.rows[r][c]?.text) continue
        if (this.active && r === this.row && c === this.column) {
          if (escapeCell(this.active.value).trim() !== text)
            this.active.value = text.replace(/\\\|/g, '|')
        } else showCell(el, text)
      }
    }
    this.model = next
    this.updateTools()
    return true
  }

  private commit(from: number, to: number, insert: string, userEvent = 'input.table') {
    if (!this.root.isConnected || this.view.state.readOnly) return
    this.view.dispatch({ changes: { from: this.from + from, to: this.from + to, insert }, userEvent })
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
    const next = cells.map((line) => '| ' + line.join(' | ') + ' |').join('\n')
    this.commit(0, this.source.length, next)
    const el = this.view.dom.querySelector<HTMLElement>('[data-qy-table="' + this.from + '"]')
    if (el) tables.get(el)?.focus(row, column)
  }

  private resize(axis: 'row' | 'column', add: boolean) {
    this.finishComposition()
    const cells = this.cells()
    if (axis === 'row') {
      if (add) cells.splice(this.row + 2, 0, Array(this.model.width).fill(''))
      else if (this.row > 0) cells.splice(this.row + 1, 1)
      this.replace(cells, Math.min(cells.length - 2, this.row + (add ? 1 : 0)), this.column)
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

  leave() {
    this.exit(this.from + this.source.length + 1)
  }

  // A focused cell owns a separate native selection. Formatting the outer
  // editor's stale selection here could change an unrelated paragraph.
  formatCell(action: EditorCommand, value?: string) {
    const field = this.active
    if (!field || this.view.state.readOnly) return false
    if (!['bold', 'italic', 'strike', 'highlight', 'underline', 'code', 'link', 'math'].includes(action))
      return false
    const state = EditorState.create({
      doc: field.value,
      selection: { anchor: field.selectionStart ?? 0, head: field.selectionEnd ?? 0 },
      extensions: [markdownSupport],
    })
    const change = format(state, action, value)
    if (!change) return false
    const next = state.update(change).state
    field.value = next.doc.toString()
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.setSelectionRange(next.selection.main.from, next.selection.main.to)
    return true
  }

  private key(event: KeyboardEvent) {
    if (isPreedit(event) || this.preedit) return
    const action = editorShortcut(event)
    const step = event.shiftKey ? -1 : 1
    const columns = this.model.width
    if (event.key === 'Escape') {
      // Leaving an unmodified final table must not mark the file dirty.
      const end = this.from + this.source.length
      this.exit(end < this.view.state.doc.length ? end + 1 : this.from > 0 ? this.from - 1 : end)
    } else if (event.key === 'Tab' || event.key === 'Enter') {
      const index = this.row * columns + this.column + step * (event.key === 'Tab' ? 1 : columns)
      if (index < 0) this.exit(this.from - 1)
      else if (index >= columns * this.model.rows.length) {
        this.column = index % columns
        this.resize('row', true)
      } else this.focus(Math.floor(index / columns), index % columns)
    } else if (action === 'redo') redo(this.view)
    else if (action === 'undo') undo(this.view)
    else if (action === 'find' || action === 'replace') showSearch(this.view, action === 'replace')
    else if (!action || !this.formatCell(action)) return
    event.stopPropagation()
    event.preventDefault()
  }

  focus(r: number, c: number) {
    this.active?.blur()
    this.row = r
    this.column = c
    const el = this.table.rows[r].cells[c]
    const field = document.createElement('input')
    field.setAttribute('aria-label', t('表格第 {row} 行，第 {column} 列', { row: r + 1, column: c + 1 }))
    field.autocomplete = 'off'
    field.value = (this.model.rows[r][c]?.text ?? '').replace(/\\\|/g, '|')
    // Parsing trims Markdown table padding. During an edit, keep the exact
    // last inserted span, including spaces and the escape spacer after a
    // trailing backslash. Otherwise every space typed can grow the padding.
    let current = this.model.rows[r][c]
    let previous = this.source
    const change = (native = false) => {
      if (this.active !== field) return
      const text = escapeCell(field.value)
      if (previous !== this.source) current = this.model.rows[r][c]
      if (current) {
        const beforePipe = this.source[current.to] === '|'
        const spacer = beforePipe && (text.match(/\\+$/)?.[0].length ?? 0) % 2 ? ' ' : ''
        const insert = text + spacer
        if (insert !== current.text) {
          this.commit(current.from, current.to, insert, native ? 'input.table' : 'input.type')
          current = { from: current.from, to: current.from + insert.length, text: insert }
          previous = this.source
        }
      } else {
        const cells = this.cells()
        cells[r + (r ? 1 : 0)][c] = text
        this.replace(cells, r, c)
      }
    }
    const finish = (event?: CompositionEvent) => {
      const edit = this.preedit
      if (!edit || this.active !== field) return
      this.preedit = undefined
      if (event) edit.end(event)
      if (edit.shouldRestore(field.value)) {
        field.value = edit.original
        field.setSelectionRange(edit.from, edit.to)
      } else if (field.value !== edit.original) change(true)
    }
    const begin = () => {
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
      if (input.isComposing) return
      // With an IME Process key down Chromium can report the final cleared
      // candidate as a non-composing deletion before compositionend. Only
      // wait if beforeinput identified it as clearing the preedit. A real
      // Backspace or cut must still be committed.
      if (input.inputType === 'deleteContentBackward' && this.preedit?.clearingCandidate) return
      if (this.preedit) finish()
      else change()
    }
    field.onkeydown = (event) => this.key(event)
    field.onblur = () => {
      if (this.active !== field) return
      finish()
      this.active = undefined
      showCell(el, this.model.rows[r]?.[c]?.text ?? '')
      this.view.requestMeasure()
    }
    el.replaceChildren(field)
    this.active = field
    field.focus({ preventScroll: true })
    field.select()
    field.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    this.updateTools()
  }
}

const tables = new WeakMap<HTMLElement, TableView>()

export function focusedTable(view: EditorView) {
  const el = view.root.activeElement
  if (!(el instanceof HTMLInputElement) || !view.dom.contains(el)) return
  const root = el.closest<HTMLElement>('[data-qy-table]')
  return root ? tables.get(root) : undefined
}

export class TableWidget extends WidgetType {
  readonly locale = getLocale()
  constructor(
    readonly source: string,
    readonly from: number,
    readonly readOnly: boolean,
  ) {
    super()
  }
  eq(other: this) {
    return (
      this.locale === other.locale &&
      this.source === other.source &&
      this.from === other.from &&
      this.readOnly === other.readOnly
    )
  }
  updateDOM(dom: HTMLElement, view: EditorView, old: this) {
    return (
      old.locale === this.locale &&
      old.readOnly === view.state.readOnly &&
      !!tables.get(dom)?.update(this.from, this.source)
    )
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('div')
    tables.set(dom, new TableView(dom, view, this.from, this.source))
    return dom
  }
}

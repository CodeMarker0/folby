import { t as tr } from './i18n'
import { fixedButton } from './ui'
import {
  Undo2,
  Redo2,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Pilcrow,
  Bold,
  Italic,
  Strikethrough,
  Underline,
  Highlighter,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Code,
  SquareCode,
  Sigma,
  Radical,
  Table2,
  Workflow,
  Minus,
  Link2,
  Image,
  ChevronDown,
  Ellipsis,
  type IconNode,
} from 'lucide'
import { undoDepth, redoDepth } from '@codemirror/commands'
import { $, dismiss, el, icon, menu, popup, sep, type Action, type Items } from './ui'
import type { EditorCommand, MarkdownEditor } from './editor'

type Spec = [string, IconNode, string?]
const specs = {
  undo: ['撤销', Undo2, 'Ctrl Z'],
  redo: ['重做', Redo2, 'Ctrl Y'],
  paragraph: ['正文', Pilcrow, 'Ctrl 0'],
  h1: ['一级标题', Heading1, 'Ctrl 1'],
  h2: ['二级标题', Heading2, 'Ctrl 2'],
  h3: ['三级标题', Heading3, 'Ctrl 3'],
  h4: ['四级标题', Heading4, 'Ctrl 4'],
  h5: ['五级标题', Heading5, 'Ctrl 5'],
  h6: ['六级标题', Heading6, 'Ctrl 6'],
  bold: ['加粗', Bold, 'Ctrl B'],
  italic: ['斜体', Italic, 'Ctrl I'],
  strike: ['删除线', Strikethrough],
  underline: ['下划线', Underline, 'Ctrl U'],
  highlight: ['高亮', Highlighter],
  bullet: ['无序列表', List, 'Ctrl Shift 8'],
  ordered: ['有序列表', ListOrdered, 'Ctrl Shift 7'],
  task: ['任务列表', ListTodo, 'Ctrl Shift 9'],
  quote: ['引用', Quote],
  code: ['行内代码', Code, 'Ctrl \x60'],
  codeBlock: ['代码块', SquareCode],
  math: ['行内公式', Sigma],
  mathBlock: ['公式块', Radical],
  link: ['链接', Link2, 'Ctrl K'],
  image: ['插入图片', Image],
  table: ['表格', Table2],
  mermaid: ['Mermaid 图表', Workflow],
  hr: ['分隔线', Minus],
} satisfies Partial<Record<EditorCommand | 'mermaid', Spec>>
type Id = keyof typeof specs
type Control = Id | 'headings' | 'more' | 'add' | 'source'
const headings: Exclude<Id, 'mermaid'>[] = ['paragraph', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']
const slashIds: Id[] = [
  'h1',
  'h2',
  'h3',
  'bullet',
  'ordered',
  'task',
  'quote',
  'codeBlock',
  'image',
  'table',
  'mathBlock',
  'mermaid',
  'hr',
  'link',
]
const toolbar: Array<Control | null> = [
  'undo',
  'redo',
  null,
  'headings',
  null,
  'bold',
  'italic',
  'strike',
  'highlight',
  null,
  'bullet',
  'ordered',
  'task',
  'quote',
  null,
  'link',
  'image',
  'table',
  'codeBlock',
  'more',
]

export class Format {
  readonly buttons = new Map<Control, HTMLButtonElement>()
  readonly bar = $('#toolbar')
  private slash = false
  private request = 0
  private headline = tr('正文')
  constructor(
    readonly editor: MarkdownEditor,
    private image: () => Promise<void>,
  ) {
    this.bar.onmousedown = (e) => e.preventDefault()
    const inner = el('div', 'tool-inner')
    this.bar.append(inner)
    for (const key of toolbar) {
      if (!key) {
        inner.append(sep())
        continue
      }
      let b: HTMLButtonElement
      if (key === 'headings') {
        b = fixedButton(
          '段落样式',
          undefined,
          () =>
            menu(
              b,
              headings.map((id) => this.action(id)),
            ),
          '',
          '正文',
          'heading',
        )
        b.append(icon(ChevronDown, 13))
      } else if (key === 'more') {
        b = fixedButton('更多格式', Ellipsis, () => menu(b, this.more()))
      } else if (key === 'source' || key === 'add') {
        continue
      } else {
        const [name, glyph, keys] = specs[key]
        b = fixedButton(name, glyph, () => this.trigger(key), keys, '', 'fmt-' + key, 17)
        b.dataset.id = key
      }
      this.buttons.set(key, b)
      inner.append(b)
    }
    this.editor.view.scrollDOM.addEventListener(
      'scroll',
      () => {
        if (this.slash) dismiss()
      },
      { passive: true },
    )
  }
  more(): Items {
    const extra: Items = []
    for (const [id, b] of this.buttons)
      if (!b.offsetWidth && id in specs) extra.push(this.action(id as Id))
    if (extra.length) extra.push(null)
    return [
      ...extra,
      this.action('underline'),
      this.action('code'),
      this.action('math'),
      this.action('mathBlock'),
      this.action('mermaid'),
      this.action('hr'),
    ]
  }
  action(id: Id): Action {
    const [name, glyph, keys] = specs[id]
    return {
      name: tr(name),
      glyph,
      keys,
      keyword: id,
      fn: () => this.trigger(id),
      checked: id !== 'mermaid' && this.editor.active.has(id),
    }
  }
  all(): Action[] {
    return (Object.keys(specs) as Id[]).map((id) => this.action(id))
  }
  trigger(key: Id) {
    if (key === 'mermaid') return this.diagram()
    if (key === 'image') return this.image()
    if (key === 'table' && this.buttons.get(key)?.offsetWidth)
      return this.tablePicker(this.buttons.get(key)!)
    this.editor.command(key)
    this.editor.focus()
  }
  private diagram() {
    const { state } = this.editor.view
    const { from, to } = state.selection.main
    const prefix = state.doc.lineAt(from).from !== from ? '\n\n' : ''
    const suffix = state.doc.lineAt(to).to !== to ? '\n\n' : '\n'
    const sample =
      prefix +
      '```mermaid\nflowchart LR\n  A[' +
      tr('构思') +
      '] --> B[' +
      tr('起草') +
      '] --> C[' +
      tr('修订') +
      ']\n```' +
      suffix
    this.editor.insert(sample, sample.length)
  }
  private tablePicker(anchor: HTMLElement) {
    const panel = el('div', 'table-picker')
    const title = el('div', 'picker-title', tr('插入表格'))
    const grid = el('div', 'grid')
    const focus = (row: number, col: number) => {
      title.textContent = tr('{x} 列 × {y} 行', { x: col, y: row })
      Array.from(grid.children).forEach((n, i) =>
        n.classList.toggle('marked', i % 8 < col && i < row * 8),
      )
    }
    for (let y = 1; y <= 6; y++)
      for (let x = 1; x <= 8; x++) {
        const b = el('button')
        b.setAttribute('aria-label', tr('{x} 列 {y} 行', { x, y }))
        b.onmouseover = b.onfocus = () => focus(y, x)
        b.onclick = () => {
          dismiss()
          this.editor.command('table', y + 'x' + x)
        }
        grid.append(b)
      }
    panel.append(title, grid)
    popup(anchor, panel)
  }
  update(changed = false) {
    if (this.slash) dismiss()
    if (changed) {
      const { state } = this.editor.view
      const line = state.doc.lineAt(state.selection.main.head)
      if (line.text === '/' && state.selection.main.head === line.to) {
        requestAnimationFrame(() => this.slashMenu())
      }
    }
    if (!this.request)
      this.request = requestAnimationFrame(() => {
        this.request = 0
        const active = this.editor.active
        this.buttons.get('undo')!.disabled = undoDepth(this.editor.view.state) === 0
        this.buttons.get('redo')!.disabled = redoDepth(this.editor.view.state) === 0
        for (const [id, button] of this.buttons) {
          if (id in specs) {
            const enabled = active.has(id as EditorCommand)
            if (enabled !== button.classList.contains('active')) {
              button.classList.toggle('active', enabled)
              button.setAttribute('aria-pressed', String(enabled))
            }
          }
        }
        const current = headings.find((h) => h !== 'paragraph' && active.has(h))
        const title = current ? tr(specs[current][0]) : tr('正文')
        if (this.headline !== title) {
          this.headline = title
          $('span', this.buttons.get('headings')).textContent = title
        }
      })
  }
  private slashMenu() {
    const { view } = this.editor
    const pos = view.state.selection.main.head
    const line = view.state.doc.lineAt(pos)
    if (view.composing || !view.hasFocus || pos !== line.to || line.text !== '/') return
    const bounds = view.coordsAtPos(pos)
    if (!bounds) return
    const options = slashIds.map((id) => {
      const a = this.action(id)
      return {
        ...a,
        fn: () => {
          if (view.state.sliceDoc(pos - 1, pos) !== '/') return
          view.dispatch({
            changes: { from: pos - 1, to: pos, insert: '' },
            selection: { anchor: pos - 1 },
          })
          if (id === 'image') return this.image()
          if (id === 'mermaid') return this.diagram()
          this.editor.command(id)
        },
      }
    })
    menu({ x: bounds.left, y: bounds.bottom }, options, 'slash', true, () => {
      this.slash = false
    })
    this.slash = true
  }
}

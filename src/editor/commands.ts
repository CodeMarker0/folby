import { t } from '../i18n'
import { syntaxTree } from '@codemirror/language'
import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type TransactionSpec,
} from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import type { EditorCommand } from './types'
import { terminalFence, toggleFence, wrapFence } from './fences'
import { isStyle, pending, setTyping, styles, type Style } from './typing'

const formats = {
  ...styles,
  code: ['`', '`', 'InlineCode'],
  math: ['$', '$', 'InlineMath'],
}

const headings = /^h([1-6])$/
const headingPrefix = /^#{1,6}(?:[\t ]+|$)/
const listPrefix = /^(?:[-+*]|\d+[.)])(?:[\t ]+|$)(?:\[[ xX]\](?:[ \t]+|$))?/
const quotePrefix = /^>(?:[ \t]?)/
const indentPrefix = /^[\t ]*/
const formatMap = new Map<string, EditorCommand>([
  ['Link', 'link'],
  ['Image', 'image'],
  ['Blockquote', 'quote'],
  ['Task', 'task'],
  ['BulletList', 'bullet'],
  ['OrderedList', 'ordered'],
  ['Table', 'table'],
  ['FencedCode', 'codeBlock'],
  ['DisplayMath', 'mathBlock'],
  ['HorizontalRule', 'hr'],
])
for (const [name, [, , type]] of Object.entries(formats)) formatMap.set(type, name as EditorCommand)

export function activeCommands(state: EditorState) {
  const active = new Set<EditorCommand>()
  const { from, to, empty } = state.selection.main
  const side = state.doc.lineAt(from).to === from ? -1 : 1
  for (let n: SyntaxNode | null = syntaxTree(state).resolve(from, side); n; n = n.parent) {
    if (n.to < to) continue
    const action = formatMap.get(n.name)
    if (action && (!empty || !isStyle(action) || (from > n.from && from < n.to))) active.add(action)
    if (/^(ATX|Setext)Heading/.test(n.name)) active.add(('h' + n.name.slice(-1)) as EditorCommand)
  }
  if (active.has('task')) active.delete('bullet')
  if (active.has('codeBlock') && terminalFence(state)) active.delete('codeBlock')
  for (const mark of pending(state)) active.add(mark)
  return active
}

export function replaceSelected(
  state: EditorState,
  text: string,
  start?: number,
  end?: number,
): TransactionSpec {
  const { from, to } = state.selection.main
  const insert = state.toText(text)
  const offset = (pos: number) => from + Math.min(insert.length, Math.max(0, pos))
  return {
    changes: { from, to, insert },
    selection: EditorSelection.single(
      offset(start ?? insert.length),
      offset(end ?? start ?? insert.length),
    ),
    scrollIntoView: true,
    userEvent: 'input.format',
  }
}

function toggleInline(state: EditorState, action: keyof typeof formats): TransactionSpec {
  const { from, to, empty } = state.selection.main
  let [left, right, type] = formats[action]
  const typing = empty && isStyle(action)
  const marks = pending(state)
  if (typing && marks.includes(action))
    return setTyping(
      from,
      marks.filter((mark) => mark !== action),
    )
  // Leaving an outer span may cross several closing marks. Carry the
  // inner styles forward without stripping them from the preceding text.
  let edge = from
  const carry: Style[] = []
  for (let node: SyntaxNode | null = syntaxTree(state).resolve(from, 1); node; node = node.parent) {
    if (typing && node.lastChild?.from === edge && node.from < from) {
      const mark = formatMap.get(node.name)
      if (isStyle(mark)) {
        if (mark === action) return setTyping(node.to, [...marks, ...carry])
        carry.push(mark)
        edge = node.to
      }
    }
    if (node.name !== type || to > node.to || (empty && from === node.from)) continue
    const begin = node.firstChild?.to ?? node.from + left.length
    const end = node.lastChild?.from ?? node.to - right.length
    if (empty && from === end && end > begin) {
      return { selection: { anchor: node.to }, scrollIntoView: true }
    }
    const inside = (n: number) => node!.from + Math.max(0, Math.min(n, end) - begin)
    return {
      changes: [
        { from: node.from, to: begin },
        { from: end, to: node.to },
      ],
      selection: EditorSelection.single(inside(from), inside(to)),
      userEvent: 'input.format',
    }
  }
  if (typing) return setTyping(from, [...marks, action])
  if (
    empty &&
    from >= left.length &&
    state.sliceDoc(from - left.length, from) === left &&
    state.sliceDoc(to, to + right.length) === right
  ) {
    return {
      changes: { from: from - left.length, to: from + right.length },
      selection: { anchor: from - left.length },
      userEvent: 'input.format',
    }
  }
  let content = state.sliceDoc(from, to)
  if (action === 'code' && content.includes('`')) {
    left = right = '`'.repeat(longestBacktickRun(content) + 1)
    if (/^`|`$/.test(content)) content = ' ' + content + ' '
  }
  // Leave selected leading/trailing whitespace outside the emphasis.
  const before = content.match(/^\s*/)?.[0] ?? ''
  const after = content.slice(before.length).match(/\s*$/)?.[0] ?? ''
  const start = before.length + left.length
  return replaceSelected(
    state,
    before + left + content.trim() + right + after,
    start,
    start + content.trim().length,
  )
}

function longestBacktickRun(text: string) {
  let count = 0
  for (const match of text.matchAll(/`+/g)) count = Math.max(match[0].length, count)
  return count
}

function transformLines(state: EditorState, action: EditorCommand): TransactionSpec {
  const { anchor, head, from, to, empty } = state.selection.main
  const first = state.doc.lineAt(from)
  const last = state.doc.lineAt(to)
  const lastNumber = !empty && last.from === to ? last.number - 1 : last.number
  const level = headings.exec(action)
  const heading = level ? '#'.repeat(+level[1]) + ' ' : ''
  const list = ['task', 'ordered', 'bullet'].includes(action)
  const changes: ChangeSpec[] = []
  const items = []
  let number = 1
  for (let i = first.number; i <= lastNumber; i++) {
    const line = state.doc.line(i)
    if (!line.text.trim() && first.number !== lastNumber) continue
    const indent = indentPrefix.exec(line.text)![0]
    const rest = line.text.slice(indent.length)
    let prefix = '',
      old = '',
      matches = false
    if (action === 'quote') {
      prefix = '> '
      old = quotePrefix.exec(rest)?.[0] ?? ''
      matches = !!old
    } else if (list) {
      old = listPrefix.exec(rest)?.[0] ?? headingPrefix.exec(rest)?.[0] ?? ''
      if (action === 'task') {
        matches = /\[[ xX]\]/.test(old)
        prefix = matches ? old : '- [ ] '
      } else if (action === 'ordered') {
        matches = /^\d/.test(old)
        prefix = number++ + '. '
      } else {
        matches = /^[-+*]/.test(old) && !old.includes('[')
        prefix = '- '
      }
    } else {
      prefix = heading
      old =
        headingPrefix.exec(rest)?.[0] ?? listPrefix.exec(rest)?.[0] ?? quotePrefix.exec(rest)?.[0] ?? ''
      matches = !!heading && old.trim() === heading.trim()
    }
    items.push({ pos: line.from + indent.length, old, prefix, matches })
  }
  const remove = items.every((item) => item.matches)
  for (const { pos, old, prefix } of items)
    changes.push({ from: pos, to: pos + old.length, insert: remove ? '' : prefix })
  const mapped = state.changes(changes)
  return {
    changes: mapped,
    selection: EditorSelection.single(mapped.mapPos(anchor, 1), mapped.mapPos(head, 1)),
    userEvent: 'input.format',
    scrollIntoView: true,
  }
}

function makeLink(state: EditorState, image: boolean, value?: string) {
  const { from, to } = state.selection.main
  const selected = state.sliceDoc(from, to)
  const selectedUrl = /^https?:\/\/\S+$/i.test(selected) && !value
  const label = (!selectedUrl && selected ? selected : image ? t('图片') : t('链接文字'))
    .replace(/\n/g, ' ')
    .replace(/([\[\]])/g, '\\$1')
  let url = value || (selectedUrl ? selected : 'https://')
  if (/[\s()]/.test(url) && !url.startsWith('<')) url = '<' + url.replace(/>/g, '%3E') + '>'
  const before = (image ? '![' : '[') + label + ']('
  const markdown = before + url + ')'
  if (value) return replaceSelected(state, markdown)
  if (selectedUrl) return replaceSelected(state, markdown, image ? 2 : 1, before.length - 2)
  return replaceSelected(state, markdown, before.length, before.length + url.length)
}

function makeBlock(state: EditorState, action: EditorCommand, value?: string): TransactionSpec {
  const { from, to } = state.selection.main
  const content = state.sliceDoc(from, to)
  const first = state.doc.lineAt(from),
    last = state.doc.lineAt(to)
  const before = from > first.from ? '\n\n' : from && state.doc.line(first.number - 1).length ? '\n' : ''
  const after =
    to < last.to
      ? '\n\n'
      : last.number === state.doc.lines
        ? '\n'
        : state.doc.line(last.number + 1).length
          ? '\n'
          : ''
  if (action === 'table') {
    const [rows, columns] = (value || '3x3')
      .split(/[x×,]/i)
      .map((n) => Math.max(1, Math.min(+n || 3, 100)))
    const cells = Array.from({ length: columns || 3 }, (_, i) => t('列 {index}', { index: i + 1 }))
    const row = (values: string[]) => '| ' + values.join(' | ') + ' |'
    const table = [
      row(cells),
      row(cells.map(() => '---')),
      ...Array.from({ length: Math.max(0, rows - 1) }, () => row(cells.map(() => ''))),
    ].join('\n')
    return replaceSelected(state, before + table + after, before.length + table.length + 1)
  }
  if (action === 'hr') return replaceSelected(state, before + '---' + after)
  if (action === 'codeBlock') {
    const language = (value || '').replace(/[^\w+#.-]/g, '')
    const toggle = !terminalFence(state) && toggleFence(state, language)
    if (toggle) return toggle
    const diagram = language === 'mermaid'
    const code =
      diagram && !content
        ? 'flowchart LR\n  A[' + t('构思') + '] --> B[' + t('起草') + '] --> C[' + t('修订') + ']'
        : content
    const marker = '`'.repeat(Math.max(3, longestBacktickRun(code) + 1))
    return wrapFence(state, code, marker, language, before, after, diagram)
  }
  const fence = '$$'
  const open = before + fence + '\n'
  return replaceSelected(
    state,
    open + content + '\n' + fence + after,
    open.length,
    open.length + content.length,
  )
}

export function format(
  state: EditorState,
  action: EditorCommand,
  value?: string,
): TransactionSpec | null {
  if (state.readOnly) return null
  if (state.selection.main.empty && isStyle(action)) return toggleInline(state, action)
  if (['codeBlock', 'mathBlock', 'hr', 'table'].includes(action)) return makeBlock(state, action, value)
  // Format the empty paragraph below a final fence, not the delimiter.
  if (terminalFence(state)) {
    const from = state.doc.length
    const exit = state.update({ changes: { from, insert: '\n' }, selection: { anchor: from + 1 } })
    const spec = format(exit.state, action, value)
    if (!spec?.changes) return null
    const changes = exit.state.changes(spec.changes)
    return changes.empty ? null : { ...spec, changes: exit.changes.compose(changes) }
  }
  if (Object.hasOwn(formats, action)) return toggleInline(state, action as keyof typeof formats)
  if (headings.test(action) || ['paragraph', 'bullet', 'ordered', 'quote', 'task'].includes(action))
    return transformLines(state, action)
  if (action === 'link' || action === 'image') return makeLink(state, action === 'image', value)
  return null
}

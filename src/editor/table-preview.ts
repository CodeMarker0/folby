import { syntaxTree } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { t } from '../i18n'
import { hint } from '../keyboard'
import { tableFormula } from '../table-math'
import { quotePrefix } from '../table-quote'
import { labelKey, references } from './references'
import { editorOptions } from './types'
import { FormulaWidget, ImageWidget } from './widgets'

// CodeMirror owns only the outer TableWidget. Its embedded image widgets
// need the same cancellation and URL cleanup on cell edits and unmount.
const images = new WeakMap<HTMLElement, ImageWidget>()
const offsets = new WeakMap<Text, number>()

// Map a click on rendered prose back to the editable string. Table cells
// unescape pipes, while markup such as ** and [] is still in the field.
export function cellCaret(el: HTMLTableCellElement, event: MouseEvent, source: string) {
  const doc = el.ownerDocument
  const { clientX: x, clientY: y } = event
  const caret = doc.caretPositionFromPoint?.(x, y)
  const range = !caret && doc.caretRangeFromPoint?.(x, y)
  const node = caret?.offsetNode ?? (range && range.startContainer)
  if (!(node instanceof Text) || !el.contains(node)) return
  const base = offsets.get(node) ?? (node === el.firstChild ? 0 : undefined)
  if (base === undefined) return
  const index = caret?.offset ?? (range ? range.startOffset : 0)
  return source.slice(0, base).replace(/\\\|/g, '|').length + index
}
export function clearTablePreviews(root: HTMLElement) {
  if (!root.firstElementChild) return
  for (const box of root.querySelectorAll<HTMLElement>('[data-qy-image-offset]')) {
    images.get(box)?.destroy(box)
    images.delete(box)
  }
}

const marks = new Map([
  ['StrongEmphasis', 'strong'],
  ['Emphasis', 'em'],
  ['InlineCode', 'code'],
  ['Underline', 'u'],
  ['Strikethrough', 's'],
  ['Highlight', 'mark'],
])

type Definitions = ReturnType<typeof references>
type Dependency = {
  key: string
  target?: string
  id?: string
  note?: { pos: number; text: string }
}

export function changedReferences(dependencies: Dependency[], definitions: Definitions) {
  return dependencies.some(({ key, target, id, note }) => {
    if (target !== definitions.links.get(key)) return true
    const next = id === undefined ? undefined : definitions.notes.get(id)
    return note?.pos !== next?.pos || note?.text !== next?.text
  })
}

export function followCellReference(event: Event) {
  return (
    event.type === 'mousedown' &&
    event instanceof MouseEvent &&
    event.button === 0 &&
    (event.ctrlKey || event.metaKey) &&
    event.target instanceof Element &&
    !!event.target.closest('[data-qy-link], [data-qy-note]')
  )
}

// Links are inert text. The same editor handler and confirmation dialog as
// ordinary links run on a deliberate Ctrl/Cmd-click. Never set an href/src.
function linkPreview(href: string) {
  const target = href.replace(/^<(.*)>$/, '$1').replace(/^www\./i, 'https://www.')
  if (!target || target.trim() !== target || /[\u0000-\u001f\u007f]/.test(target)) return
  if (!/^https?:\/\//i.test(target)) {
    try {
      const path = decodeURIComponent(target.split('#', 1)[0])
      if (/^[\\/]|[:\u0000-\u001f\u007f]/.test(path)) return
    } catch {
      return
    }
  }
  const el = document.createElement('span')
  el.className = 'qy-link'
  el.dataset.qyLink = target
  el.title = t('{key} + 点击打开', { key: hint('Ctrl') }) + ' · ' + target
  return el
}

function notePreview(id: string, note: { pos: number; text: string }) {
  const el = document.createElement('sup')
  el.className = 'qy-note'
  el.dataset.qyNote = String(note.pos)
  el.title = note.text + ' · ' + t('{key} + 点击查看脚注', { key: hint('Ctrl') })
  el.textContent = id
  return el
}

// Reuse the document's GFM TableCell tree. Its ranges still include escaped
// pipes, so translate them for display only after slicing the original text.
export function showCell(
  el: HTMLTableCellElement,
  view: EditorView,
  from: number,
  text: string,
  metadataEnd: number,
) {
  clearTablePreviews(el)
  const { state } = view
  const dependencies: Dependency[] = []
  const slice = (start: number, end: number) =>
    text.slice(start - from, end - from).replace(/\\\|/g, '|')
  const fragment = (start: number, end: number, nested = false) => {
    const node = document.createTextNode(slice(start, end))
    if (start !== from || nested) offsets.set(node, start - from)
    return node
  }
  const to = from + text.length
  function formula(value: string, display: boolean, start: number, end: number) {
    const box = new FormulaWidget(value, null, display).toDOM(view)
    box.dataset.mathFrom = String(start - from)
    box.dataset.mathTo = String(end - from)
    return box
  }
  let cell: SyntaxNode | null = text ? syntaxTree(state).resolve(from, 1) : null
  while (cell && cell.name !== 'TableCell') cell = cell.parent
  if (!cell || cell.from !== from || cell.to !== to) {
    el.textContent = slice(from, to)
    return dependencies
  }

  function reference(node: SyntaxNode, depth: number) {
    const image = node.name === 'Image'
    const [open, close, destination] = node.getChildren('LinkMark')
    if (!open || !close || (!image && open.to >= close.from)) return
    const label = slice(open.to, close.from)
    const url = node.getChild('URL')
    let target = url && slice(url.from, url.to)
    if (!target) {
      // An explicit empty destination [text]() is never a shortcut.
      if (destination) return
      const definitions = references(state, metadataEnd)
      const alias = node.getChild('LinkLabel')
      const name = alias && slice(alias.from + 1, alias.to - 1)
      const key = labelKey(name || label)
      const id = !image && !alias && label.startsWith('^') ? label.slice(1) : undefined
      const note = id === undefined ? undefined : definitions.notes.get(id)
      const resolved = definitions.links.get(key)
      // Track missing definitions too, so writing one later updates the cell.
      dependencies.push({ key, target: resolved, id, note })
      if (id && note) return notePreview(id, note)
      if (!resolved) return
      target = resolved
    }
    if (image) {
      const src = target.replace(/^<(.*)>$/, '$1')
      const widget = new ImageWidget(src, label, null, state.facet(editorOptions).resolveImage)
      const box = widget.toDOM(view)
      if (!view.state.readOnly) box.title = t('单击编辑，拖动移动图片')
      box.dataset.qyImageOffset = String(node.from - from)
      box.dataset.qyImageLength = String(node.to - node.from)
      images.set(box, widget)
      return box
    }
    const link = linkPreview(target)
    if (!link) return
    if (node.name === 'Autolink') link.append(fragment(open.to, close.from))
    else render(link, node, open.to, close.from, depth + 1)
    return link
  }

  function preview(node: SyntaxNode, depth: number) {
    if (node.name === 'NamedAnchor') return document.createTextNode('')
    if (node.name === 'Link' || node.name === 'Autolink' || node.name === 'Image')
      return reference(node, depth)
    if (node.name === 'InlineMath')
      return formula(slice(node.from + 1, node.to - 1), false, node.from + 1, node.to - 1)
    if (node.name === 'URL') {
      const url = slice(node.from, node.to)
      if (!/^(?:https?:\/\/|www\.)/i.test(url)) return
      const link = linkPreview(url)
      if (link) link.append(fragment(node.from, node.to, true))
      return link
    }
    if (node.name === 'Escape') return fragment(node.from + 1, node.to)
    const tag = marks.get(node.name)
    if (!tag) return
    const left = node.firstChild,
      right = node.lastChild
    if (!left || !right || left.to > right.from) return
    const child = document.createElement(tag)
    if (tag === 'code') child.append(fragment(left.to, right.from))
    else render(child, node, left.to, right.from, depth + 1)
    return child
  }

  function render(parent: HTMLElement, node: SyntaxNode, start: number, end: number, depth: number) {
    let pos = start
    if (depth < 24) {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.from < pos || child.to > end) continue
        const span = preview(child, depth)
        if (!span) continue
        if (child.from > pos) parent.append(fragment(pos, child.from))
        parent.append(span)
        pos = child.to
      }
    }
    if (pos < end) parent.append(fragment(pos, end))
  }

  el.replaceChildren()
  const quote = quotePrefix(text)
  const parent = quote ? document.createElement('blockquote') : el
  if (quote) {
    parent.className = 'qy-quote'
    el.append(parent)
  }
  const start = from + quote.length
  const display = text.startsWith('$$', quote.length) && tableFormula(slice(start, to))
  if (display) parent.append(formula(display, true, start + 2, to - 2))
  else render(parent, cell, start, to, 0)
  return dependencies
}

// Text can start after hidden formatting, link syntax or an escaped pipe.
// Wrap only the affected text nodes so a search never reloads media.
export function markCell(el: HTMLElement, source: string, from: number, to: number) {
  const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const marked: [HTMLElement, Text][] = []
  const content: Text[] = []
  while (nodes.nextNode()) content.push(nodes.currentNode as Text)
  for (const node of content) {
    const offset = offsets.get(node) ?? (node === el.firstChild ? 0 : undefined)
    if (offset == null || offset >= to || offset + node.length * 2 <= from) continue
    const index = (n: number) =>
      n <= offset
        ? 0
        : node.data.includes('|')
          ? source.slice(offset, n).replace(/\\\|/g, '|').length
          : n - offset
    const start = index(from)
    const end = Math.min(node.length, index(to))
    if (end <= start) continue
    const wrap = document.createElement('span')
    const mark = document.createElement('span')
    mark.className = 'cm-searchMatch cm-searchMatch-selected'
    mark.textContent = node.data.slice(start, end)
    wrap.append(node.data.slice(0, start), mark, node.data.slice(end))
    node.replaceWith(wrap)
    marked.push([wrap, node])
  }
  return () => {
    for (const [wrap, node] of marked) wrap.replaceWith(node)
  }
}

import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { t } from '../i18n'
import { hint } from '../keyboard'
import { quotePrefix } from '../table-quote'
import { labelKey, references } from './references'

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
  state: EditorState,
  from: number,
  text: string,
  metadataEnd: number,
) {
  const dependencies: Dependency[] = []
  const slice = (start: number, end: number) =>
    text.slice(start - from, end - from).replace(/\\\|/g, '|')
  const to = from + text.length
  let cell: SyntaxNode | null = text ? syntaxTree(state).resolve(from, 1) : null
  while (cell && cell.name !== 'TableCell') cell = cell.parent
  if (!cell || cell.from !== from || cell.to !== to) {
    el.textContent = slice(from, to)
    return dependencies
  }

  function reference(node: SyntaxNode, depth: number) {
    const [open, close, destination] = node.getChildren('LinkMark')
    if (!open || !close || open.to >= close.from) return
    const url = node.getChild('URL')
    let target = url && slice(url.from, url.to)
    if (!target) {
      // An explicit empty destination [text]() is never a shortcut.
      if (destination) return
      const definitions = references(state, metadataEnd)
      const label = slice(open.to, close.from)
      const alias = node.getChild('LinkLabel')
      const name = alias && slice(alias.from + 1, alias.to - 1)
      const key = labelKey(name || label)
      const id = !alias && label.startsWith('^') ? label.slice(1) : undefined
      const note = id === undefined ? undefined : definitions.notes.get(id)
      const resolved = definitions.links.get(key)
      // Track missing definitions too, so writing one later updates the cell.
      dependencies.push({ key, target: resolved, id, note })
      if (id && note) return notePreview(id, note)
      if (!resolved) return
      target = resolved
    }
    const link = linkPreview(target)
    if (!link) return
    if (node.name === 'Autolink') link.textContent = slice(open.to, close.from)
    else render(link, node, open.to, close.from, depth + 1)
    return link
  }

  function preview(node: SyntaxNode, depth: number) {
    if (node.name === 'Link' || node.name === 'Autolink') return reference(node, depth)
    if (node.name === 'URL') {
      const url = slice(node.from, node.to)
      if (!/^(?:https?:\/\/|www\.)/i.test(url)) return
      const link = linkPreview(url)
      if (link) link.textContent = url
      return link
    }
    if (node.name === 'Escape') return slice(node.from + 1, node.to)
    const tag = marks.get(node.name)
    if (!tag) return
    const left = node.firstChild,
      right = node.lastChild
    if (!left || !right || left.to > right.from) return
    const child = document.createElement(tag)
    if (tag === 'code') child.textContent = slice(left.to, right.from)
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
        if (child.from > pos) parent.append(slice(pos, child.from))
        parent.append(span)
        pos = child.to
      }
    }
    if (pos < end) parent.append(slice(pos, end))
  }

  el.replaceChildren()
  const quote = quotePrefix(text)
  if (quote) {
    const block = document.createElement('blockquote')
    block.className = 'qy-quote'
    render(block, cell, from + quote.length, to, 0)
    el.append(block)
  } else render(el, cell, from, to, 0)
  return dependencies
}

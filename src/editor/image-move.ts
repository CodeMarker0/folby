import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import type { EditorState, Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { t } from '../i18n'
import { quotePrefix } from '../table-quote'
import { type Point, type Landing, motionAllowed, startDrag } from './drag'
import { metadataEnd } from './metadata'
import { escapeCell, parseRow } from './table-model'

type Picture = { from: number; to: number; markdown: string; block: boolean; insideTable: boolean }
type Target = { at: number; prefix: string; suffix: string; table?: number }

export function pictureAt(state: EditorState, position: number): Picture | undefined {
  let node: SyntaxNode | null = syntaxTree(state).resolve(position, 1)
  while (node && node.name !== 'Image') node = node.parent
  if (!node || node.from !== position) return
  // A linked picture moves with its link. A partial or nested selection
  // could leave empty formatting delimiters or a broken destination.
  if (node.parent?.name === 'Link') {
    const [open, close] = node.parent.getChildren('LinkMark')
    if (open?.to !== node.from || close?.from !== node.to) return
    node = node.parent
  }
  if (!node.parent || !['Paragraph', 'TableCell'].includes(node.parent.name)) return
  const { from, to } = node
  const line = state.doc.lineAt(from)
  if (to > line.to) return
  const markdown = state.sliceDoc(from, to)
  return {
    from,
    to,
    markdown,
    block: line.text.trim() === markdown,
    insideTable: node.parent.name === 'TableCell',
  }
}

function removal(doc: Text, picture: Picture) {
  let { from, to } = picture
  const line = doc.lineAt(from)
  let insert = ''
  if (picture.insideTable) {
    const left = doc.sliceString(line.from, from),
      right = doc.sliceString(to, line.to)
    if (!(left + right).trim()) insert = '|  |'
    else if (parseRow(left + right, 0).length !== parseRow(line.text, 0).length)
      insert = !left.trim() ? '| ' : ' |'
  } else if (picture.block) {
    from = line.from
    to = line.to
    if (to < doc.length) {
      to++
      if (to < doc.length && !doc.lineAt(to).length) to++
    } else if (from > 0) {
      from--
      if (from > 0 && !doc.lineAt(from).length) from--
    }
  }
  return { from, to, insert }
}

export function imageChange(doc: Text, picture: Picture, target: Target) {
  const remove = removal(doc, picture)
  const { at, prefix, suffix, table } = target
  if (at >= remove.from && at <= remove.to) return
  const markdown = table === undefined ? picture.markdown : escapeCell(picture.markdown)
  const insert = prefix + markdown + suffix
  const changes = [remove, { from: at, insert }]
  const delta = remove.insert.length - (remove.to - remove.from)
  const start = at + prefix.length + (remove.to < at ? delta : 0)
  const anchor = table === undefined ? start + markdown.length : table + (remove.to <= table ? delta : 0)
  return {
    changes,
    selection: { anchor },
    annotations: isolateHistory.of('full'),
    userEvent: table === undefined ? 'move.image' : 'select.table.move',
  }
}

function cellTarget(doc: Text, cell: HTMLTableCellElement, x: number, hit: Element) {
  const table = Number(cell.closest<HTMLElement>('[data-qy-table]')?.dataset.qyTable)
  if (!Number.isSafeInteger(table)) return
  const r = (cell.parentElement as HTMLTableRowElement).rowIndex
  const line = doc.line(doc.lineAt(table).number + (r ? r + 1 : 0))
  const cells = parseRow(line.text, line.from)
  const here = cells[cell.cellIndex]
  const rect = cell.getBoundingClientRect()
  const adjacent = hit.closest<HTMLElement>('[data-qy-image-offset]')
  if (adjacent && here && !adjacent.closest('[data-qy-link]')) {
    const box = adjacent.getBoundingClientRect()
    const after = x >= box.left + box.width / 2
    const at =
      here.from +
      Number(adjacent.dataset.qyImageOffset) +
      (after ? Number(adjacent.dataset.qyImageLength) : 0)
    return {
      target: { at, prefix: '', suffix: '', table },
      line: new DOMRect((after ? box.right : box.left) - 1, box.top, 2, box.height),
    }
  }
  const right = x >= rect.left + rect.width / 2
  let target: Target
  if (here) {
    const at = right ? here.to : here.from + quotePrefix(here.text).length
    target = { at, prefix: '', suffix: '', table }
  } else {
    const trailing = parseRow(line.text + ' x |', 0).length === cells.length + 1
    target = {
      at: line.to,
      prefix: (trailing ? '' : ' |') + '  |'.repeat(cell.cellIndex - cells.length) + ' ',
      suffix: ' |',
      table,
    }
  }
  const lineX = here?.text ? (right ? rect.right - 7 : rect.left + 7) : rect.left + rect.width / 2
  return { target, line: new DOMRect(lineX - 1, rect.top + 6, 2, rect.height - 12) }
}

function proseTarget(
  view: EditorView,
  picture: Picture,
  point: Point,
  hit: Element,
): { target: Target; line: DOMRect } | undefined {
  const { state } = view
  const { doc } = state
  const pos = view.posAtCoords(point)
  if (pos === null || pos < metadataEnd(state)) return
  const line = doc.lineAt(pos)
  const tree = syntaxTree(state)
  if (!picture.block && !picture.insideTable && line.length && hit.closest('.cm-line')) {
    const node = tree.resolve(pos, 0)
    if (node.name === 'Paragraph' || node.name === 'Document') {
      const coords = view.coordsAtPos(pos)
      if (coords)
        return {
          target: { at: pos, prefix: '', suffix: '' },
          line: new DOMRect(coords.left - 1, coords.top, 2, coords.bottom - coords.top),
        }
    }
  }
  // Snap to a Markdown block boundary. Never split a list, fence or formula.
  let top = line.from,
    bottom = line.to
  let node = tree.resolve(pos, pos === line.to ? -1 : 1)
  while (node.parent && node.parent.name !== 'Document') node = node.parent
  if (node.name !== 'Document' && node.from <= line.to && node.to >= line.from) {
    top = doc.lineAt(node.from).from
    bottom = doc.lineAt(node.to).to
  }
  if (top < metadataEnd(state)) return
  const first = view.lineBlockAt(top),
    last = view.lineBlockAt(bottom)
  const y1 = view.documentTop + first.top,
    y2 = view.documentTop + last.bottom
  const after = point.y >= (y1 + y2) / 2
  const rect =
    hit.closest('.cm-line')?.getBoundingClientRect() ?? view.contentDOM.getBoundingClientRect()
  const empty = top === bottom
  const at = after ? bottom : top
  const needsBefore = top > 0 && doc.lineAt(top - 1).length > 0
  const needsAfter = bottom < doc.length && doc.lineAt(bottom + 1).length > 0
  const target = {
    at,
    prefix: !empty && after ? '\n\n' : needsBefore ? '\n' : '',
    suffix: !empty && !after ? '\n\n' : needsAfter ? '\n' : '',
  }
  const y = empty ? (y1 + y2) / 2 : after ? y2 : y1
  return { target, line: new DOMRect(rect.left, y - 1, rect.width, 2) }
}

export function dragPicture(
  view: EditorView,
  event: PointerEvent,
  box: HTMLElement,
  from: number,
  click: () => void,
) {
  const picture = pictureAt(view.state, from)
  if (!picture) return
  const origin = removal(view.state.doc, picture)
  const locate = (point: Point): Landing | undefined => {
    const hit = view.root.elementFromPoint(point.x, point.y)
    if (!hit || !view.contentDOM.contains(hit) || box.contains(hit)) return
    const cell = hit.closest<HTMLTableCellElement>('.qy-table td,.qy-table th')
    if (!cell && hit.closest('.qy-table')) return
    const dest = cell
      ? cellTarget(view.state.doc, cell, point.x, hit)
      : proseTarget(view, picture, point, hit)
    if (!dest || (dest.target.at >= origin.from && dest.target.at <= origin.to)) return
    return {
      line: dest.line,
      drop() {
        const change = imageChange(view.state.doc, picture, dest.target)
        if (!change) return
        const tr = view.state.update(change)
        const at = tr.changes.mapPos(dest.target.at, -1) + dest.target.prefix.length
        const moved = pictureAt(tr.state, at + (picture.markdown.startsWith('[') ? 1 : 0))
        if (!moved || moved.from !== at || moved.insideTable !== (dest.target.table !== undefined))
          return
        view.dispatch(tr)
        view.focus()
        if (!motionAllowed()) return
        const landed =
          dest.target.table === undefined
            ? Array.from(view.contentDOM.querySelectorAll<HTMLElement>('.cm-line .qy-image')).find(
                (el) => view.posAtDOM(el) === at,
              )
            : cell
        if (landed?.isConnected)
          landed.animate(
            [
              { opacity: 0.5, transform: 'translateY(-4px)' },
              { opacity: 1, transform: 'none' },
            ],
            { duration: 200, easing: 'ease-out' },
          )
      },
    }
  }
  startDrag(view, event, {
    source: box,
    click,
    locate,
    ghost() {
      const tag = document.createElement('div')
      const img = box.querySelector('img')
      if (img?.naturalWidth) tag.append(img.cloneNode())
      else tag.textContent = t('图片')
      return tag
    },
  })
}

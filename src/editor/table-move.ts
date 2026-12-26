import type { EditorView } from '@codemirror/view'
import { GripHorizontal, GripVertical, createElement } from 'lucide'
import { t } from '../i18n'
import { type Axis, movedIndex } from './table-model'
import { startDrag, motionAllowed } from './drag'

type Move = (axis: Axis, from: number, to: number) => void

function grip(axis: Axis) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'qy-table-grip qy-' + axis + '-grip'
  const label = axis === 'row' ? t('移动行') : t('移动列')
  const arrows = axis === 'row' ? '↑ ↓' : '← →'
  button.title = label + ' · ' + arrows
  button.setAttribute('aria-label', label)
  button.append(
    createElement(axis === 'row' ? GripVertical : GripHorizontal, {
      width: 16,
      height: 16,
      'aria-hidden': 'true',
    }),
  )
  return button
}

export function installTableMoves(
  view: EditorView,
  root: HTMLElement,
  table: HTMLTableElement,
  move: Move,
) {
  const scroller = table.parentElement!
  const rows = table.rows
  const headers = rows[0].cells
  const row = grip('row'),
    column = grip('column')
  let r = 1,
    c = 0
  if (rows.length > 2) root.append(row)
  if (headers.length > 1) root.append(column)
  function position() {
    if (!root.isConnected || view.dom.classList.contains('qy-dragging')) return
    const box = root.getBoundingClientRect()
    const cell = headers[c].getBoundingClientRect()
    const rect = rows[r]?.getBoundingClientRect()
    const x = cell.left + cell.width / 2 - box.left
    column.hidden = x < 12 || x > box.width - 12
    column.style.left = x + 'px'
    row.hidden = r === 0
    if (r && rect) {
      row.style.top = rect.top + rect.height / 2 - box.top + 'px'
    }
  }
  function follow(event: Event) {
    const cell = event.target instanceof Element && event.target.closest('td, th')
    if (!(cell instanceof HTMLTableCellElement) || cell.closest('table') !== table) return
    if (
      event instanceof PointerEvent &&
      event.relatedTarget instanceof Node &&
      cell.contains(event.relatedTarget)
    )
      return
    r = (cell.parentElement as HTMLTableRowElement).rowIndex
    c = cell.cellIndex
    position()
  }
  root.addEventListener('pointerover', follow)
  root.addEventListener('focusin', follow)
  scroller.addEventListener('scroll', position, { passive: true })
  row.hidden = column.hidden = true
  for (const axis of ['row', 'column'] as const) {
    const byRow = axis === 'row'
    const handle = byRow ? row : column
    const count = byRow ? rows.length : headers.length
    const first = byRow ? 1 : 0
    const index = () => (byRow ? r : c)
    const bounds = (i: number) => (byRow ? rows[i] : headers[i]).getBoundingClientRect()
    const commit = (from: number, to: number) => {
      if (to < first || to >= count || to === from) return
      move(axis, from, to)
      if (byRow) r = to
      else c = to
      position()
    }
    handle.onkeydown = (e) => {
      const step =
        e.key === (byRow ? 'ArrowUp' : 'ArrowLeft')
          ? -1
          : e.key === (byRow ? 'ArrowDown' : 'ArrowRight')
            ? 1
            : 0
      if (!step) return
      e.preventDefault()
      e.stopPropagation()
      commit(index(), index() + step)
    }
    handle.onpointerdown = (e) => {
      const from = index()
      if (from < first || from >= count) return
      const marked: HTMLElement[] = []
      const clear = () => marked.forEach((el) => el.classList.remove('qy-moving-cell'))
      startDrag(view, e, {
        source: handle,
        horizontal: byRow ? undefined : scroller,
        ghost() {
          if (byRow) marked.push(...rows[from].cells)
          else for (const line of rows) marked.push(line.cells[from])
          for (const el of marked) el.classList.add('qy-moving-cell')
          const tag = document.createElement('div')
          tag.append(
            handle.firstElementChild!.cloneNode(true),
            (byRow ? t('行') : t('列')) + ' ' + (from + 1),
          )
          return tag
        },
        cleanup: clear,
        locate({ x, y }) {
          const box = scroller.getBoundingClientRect()
          if (x < box.left - 16 || x > box.right + 16 || y < box.top - 16 || y > box.bottom + 16) return
          let low = first,
            high = count
          while (low < high) {
            const mid = (low + high) >> 1
            const b = bounds(mid)
            const threshold = mid < from ? 0.56 : 0.44
            if (byRow ? y < b.top + b.height * threshold : x < b.left + b.width * threshold) high = mid
            else low = mid + 1
          }
          const to = low > from ? low - 1 : low
          if (to === from) return
          const b = bounds(to)
          const clip = view.scrollDOM.getBoundingClientRect()
          const top = Math.max(box.top, clip.top)
          const bottom = Math.min(box.bottom, clip.bottom)
          const line = byRow
            ? new DOMRect(box.left, (to < from ? b.top : b.bottom) - 1, box.width, 2)
            : new DOMRect((to < from ? b.left : b.right) - 1, top, 2, bottom - top)
          return { line, drop: () => commit(from, to) }
        },
      })
    }
  }
}

// Animate the visible strip only. Long tables may have thousands of cells.
export function animateTableMove(table: HTMLTableElement, axis: Axis, from: number, to: number) {
  if (!motionAllowed()) return
  const tracks: { r: number; c?: number; before: number; land: boolean }[] = []
  const byRow = axis === 'row'
  const start = Math.min(from, to),
    end = Math.max(from, to)
  const rows = table.rows
  for (let r = byRow ? start : 0; r <= (byRow ? end : rows.length - 1); r++) {
    const row = rows[r],
      box = row.getBoundingClientRect()
    if (box.bottom < 0) continue
    if (box.top > window.innerHeight || tracks.length >= 120) break
    if (byRow) tracks.push({ r: movedIndex(r, from, to), before: box.top, land: r === from })
    else
      for (let c = start; c <= end; c++) {
        const cell = row.cells[c].getBoundingClientRect()
        if (cell.left > window.innerWidth) break
        if (cell.right >= 0)
          tracks.push({ r, c: movedIndex(c, from, to), before: cell.left, land: c === from })
      }
  }
  return () => {
    if (!table.isConnected) return
    const animations = tracks.map(({ r, c, before, land }) => {
      const element = c === undefined ? rows[r] : rows[r].cells[c]
      const b = element.getBoundingClientRect()
      return { element, land, d: before - (byRow ? b.top : b.left) }
    })
    animations.forEach(({ element, land, d }) => {
      const shift = land ? Math.sign(d) * Math.min(18, Math.abs(d)) : d
      element.animate(
        [
          {
            transform: `translate${byRow ? 'Y' : 'X'}(${shift}px)`,
            ...(land ? { backgroundColor: 'var(--selection)' } : {}),
          },
          { transform: 'none' },
        ],
        { duration: land ? 280 : 175, easing: 'cubic-bezier(.2,.75,.25,1)' },
      )
    })
  }
}

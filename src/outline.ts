import { t as tr } from './i18n'
import type { Heading } from './document'
import { el, icon } from './ui'
import { ChevronRight } from 'lucide'
import { Branches, hasChildren, parentHeading } from './branches'

const height = 30
const buffer = 7
export function activeIndex(list: Heading[], pos: number) {
  let lo = 0,
    hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (list[mid].pos <= pos) lo = mid + 1
    else hi = mid
  }
  return list.length ? Math.max(0, lo - 1) : -1
}

export function visibleRange(length: number, scrollTop: number, viewport: number) {
  const top = Math.max(0, Math.min(scrollTop, Math.max(0, length * height - viewport)))
  return {
    start: Math.max(0, Math.floor(top / height) - buffer),
    end: Math.min(length, Math.ceil((top + viewport) / height) + buffer),
  }
}

// The full heading index remains available for binary search. Only visible
// rows and a few neighbours own DOM nodes, even on WebKitGTK.
export class Outline {
  private list: Heading[] = []
  private all: Heading[] = []
  private byTab = new WeakMap<object, Branches>()
  private branches = new Branches()
  private owner?: object
  private first = 1
  private cursor = 0
  private active = -1
  private focused = -1
  private scrollFrame = 0
  private viewport = 0
  private rows = new Map<number, HTMLButtonElement>()
  private recycled: HTMLButtonElement[] = []
  private content = el('div', 'outline-space')
  private empty = el('div', 'empty', tr('添加标题后，在这里快速跳转'))
  private warning = el('div', 'outline-limit', tr('仅显示前 10 万个标题'))
  translate() {
    this.empty.textContent = tr('添加标题后，在这里快速跳转')
    this.warning.textContent = tr('仅显示前 10 万个标题')
  }
  constructor(
    readonly container: HTMLElement,
    private jump: (heading: Heading) => void,
    private context: (index: number, e: MouseEvent) => void,
  ) {
    container.append(this.content, this.empty, this.warning)
    this.warning.hidden = true
    container.addEventListener(
      'scroll',
      () => {
        if (!this.scrollFrame)
          this.scrollFrame = requestAnimationFrame(() => {
            this.scrollFrame = 0
            this.render()
          })
      },
      { passive: true },
    )
    container.addEventListener('keydown', (e) => {
      if (!(e.target instanceof HTMLButtonElement) || e.isComposing) return
      const i = Number(e.target.dataset.index)
      const dist = Math.max(1, Math.floor(this.viewport / height) - 1)
      const source = this.sourceIndex(i)
      const parent = hasChildren(this.all, source)
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        const collapse = e.key === 'ArrowLeft'
        if (parent && this.branches.has(source) !== collapse) {
          this.toggle(i)
          return
        }
        const target = collapse ? parentHeading(this.list, i) : parent ? i + 1 : -1
        if (target >= 0) this.focusAt(target)
        return
      }
      const positions: Record<string, number> = {
        ArrowUp: i - 1,
        ArrowDown: i + 1,
        PageUp: i - dist,
        PageDown: i + dist,
        End: this.list.length - 1,
        Home: 0,
      }
      if (!Object.hasOwn(positions, e.key)) return
      e.preventDefault()
      const index = Math.max(0, Math.min(this.list.length - 1, positions[e.key]))
      this.focusAt(index)
    })
    container.addEventListener('focusout', (ev) => {
      if (!container.contains(ev.relatedTarget as Node | null)) {
        this.focused = -1
        this.adjustTabStops()
      }
    })
    new ResizeObserver(([entry]) => {
      this.viewport = Math.round(entry.contentRect.height)
      if (this.viewport) this.reveal(this.active)
      this.render()
    }).observe(container)
  }
  private focusAt(index: number) {
    this.reveal(index)
    // Recycling the previous row fires focusout synchronously.
    this.render()
    this.rows.get(index)?.focus({ preventScroll: true })
  }
  private sourceIndex(i: number) {
    return this.list === this.all ? i : activeIndex(this.all, this.list[i]?.pos ?? 0)
  }
  private toggle(i: number) {
    const source = this.sourceIndex(i)
    if (!hasChildren(this.all, source)) return
    this.branches.set(this.all, source, !this.branches.has(source))
    this.refresh(this.all)
    this.focusAt(i)
  }
  get folded() {
    return !!this.branches.size
  }
  expandAll() {
    this.branches.clear()
    this.refresh(this.all)
  }
  set(headings: Heading[], truncated = false, owner?: object) {
    if (this.owner === owner && this.all === headings && this.warning.hidden === !truncated) return
    const previous = this.owner === owner ? this.all : undefined
    if (owner && this.owner !== owner) {
      this.branches = this.byTab.get(owner) ?? new Branches()
      this.byTab.set(owner, this.branches)
    }
    this.owner = owner
    this.all = headings
    this.first = headings.reduce((a, h) => Math.min(a, h.level), 6)
    this.empty.hidden = headings.length > 0
    this.warning.hidden = !truncated
    this.refresh(previous)
  }
  private refresh(previous?: Heading[]) {
    this.list = this.branches.visible(this.all, previous)
    this.content.style.height = this.list.length * height + 'px'
    if (this.focused >= this.list.length) this.focused = -1
    const old = this.active
    this.active = activeIndex(this.list, this.cursor)
    if (old !== this.active) this.reveal(this.active)
    this.render()
  }
  locate(pos: number, owner = this.owner) {
    this.cursor = pos
    if (owner !== this.owner) return
    const active = activeIndex(this.list, pos)
    if (active === this.active) return
    this.active = active
    this.reveal(active)
    this.render()
  }
  private reveal(i: number) {
    if (i < 0 || !this.viewport) return
    const top = i * height,
      y = this.container.scrollTop
    if (top < y) this.container.scrollTop = top
    else if (top + height > y + this.viewport) this.container.scrollTop = top + height - this.viewport
  }
  private adjustTabStops() {
    const selected = this.focused >= 0 ? this.focused : this.active
    const stop = this.rows.has(selected) ? selected : this.rows.keys().next().value
    for (const [i, row] of this.rows) row.tabIndex = i === stop ? 0 : -1
  }
  private row() {
    const recycled = this.recycled.pop()
    if (recycled) return recycled
    const node = el('button', 'outline-item')
    node.type = 'button'
    node.append(el('span', 'outline-label'))
    node.onclick = (e) => {
      const index = Number(node.dataset.index)
      if ((e.target as Element).closest('.outline-branch')) this.toggle(index)
      else this.jump(this.list[index])
    }
    node.onfocus = () => {
      this.focused = Number(node.dataset.index)
      this.adjustTabStops()
    }
    node.oncontextmenu = (e) => {
      e.preventDefault()
      this.context(this.sourceIndex(Number(node.dataset.index)), e)
    }
    return node
  }
  private render() {
    this.content.classList.toggle('scrollable', this.list.length * height > this.viewport)
    const { start, end } =
      this.list.length && this.viewport
        ? visibleRange(this.list.length, this.container.scrollTop, this.viewport)
        : { start: 0, end: 0 }
    for (const [i, node] of this.rows) {
      if (i < start || i >= end) {
        this.rows.delete(i)
        node.remove()
        if (this.recycled.length < 32) this.recycled.push(node)
      }
    }
    if (end === start) return
    // Insert backwards to preserve document order during upward scrolling.
    let anchor: HTMLButtonElement | null = null
    for (let i = end - 1; i >= start; i--) {
      const h = this.list[i]
      let node = this.rows.get(i)
      if (!node) {
        node = this.row()
        node.dataset.index = String(i)
        node.style.top = i * height + 'px'
        this.content.insertBefore(node, anchor)
        this.rows.set(i, node)
      }
      const label = h.label || tr('未命名标题')
      const caption = node.firstElementChild!
      if (caption.textContent !== label) {
        caption.textContent = label
        node.title = label
      }
      const index = this.sourceIndex(i)
      const branch = node.children[1] as HTMLElement | undefined
      if (hasChildren(this.all, index)) {
        const closed = this.branches.has(index)
        node.setAttribute('aria-expanded', String(!closed))
        const arrow = branch ?? el('span', 'outline-branch')
        if (!branch) {
          arrow.append(icon(ChevronRight, 13))
          arrow.setAttribute('aria-hidden', 'true')
          node.append(arrow)
        }
        arrow.title = closed ? tr('展开子标题') : tr('收起子标题')
      } else {
        branch?.remove()
        node.removeAttribute('aria-expanded')
      }
      node.style.setProperty('--depth', String(h.level - this.first))
      node.classList.toggle('current', i === this.active)
      if (i === this.active) node.setAttribute('aria-current', 'location')
      else node.removeAttribute('aria-current')
      anchor = node
    }
    this.adjustTabStops()
  }
}

import { getLocale, t as tr } from './i18n'
import {
  ChevronDown,
  FileText,
  FilePenLine,
  Loader,
  Save,
  SaveAll,
  X,
  ArrowLeft,
  ArrowRight,
  Undo2,
} from 'lucide'
import { $, btn, el, icon, label, menu, palette, run, type Items } from './ui'
import { dirty, type Session, type Tab } from './session'
import type { Entry } from './document'
import { browser } from './host'

interface Handlers {
  focus: () => void
  rename: (path: string, name: string) => unknown
  fileItems: (entry: Entry) => Items
}
interface Parts {
  row: HTMLDivElement
  trigger: HTMLElement
  name: HTMLSpanElement
  close: HTMLButtonElement
  loading: boolean
}

function tabLabel(name: string) {
  return name.replace(/^(.*\S)\.(?:md|markdown|mdown|mkdn?|mdx)$/i, '$1')
}

export class TabStrip {
  private readonly elements = new Map<Tab, Parts>()
  private readonly root = $('#tabs')
  private readonly overview = btn(
    tr('所有标签页'),
    ChevronDown,
    () => this.list(),
    '',
    '',
    'overview',
    15,
  )
  private locale = getLocale()
  private frame = 0
  private drag?: { id: number; tab: Tab; start: number; over: number; active: boolean }
  private suppress = false
  constructor(
    private readonly session: Session,
    private actions: Handlers,
  ) {
    if (browser) this.root.setAttribute('role', 'group')
    this.overview.hidden = true
    $('#new').append(this.overview)
    new ResizeObserver(() => this.reveal()).observe(this.root)
    this.root.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
        if (this.root.scrollWidth <= this.root.clientWidth) return
        this.root.scrollLeft += e.deltaY
        e.preventDefault()
      },
      { passive: false },
    )
    this.root.addEventListener('pointermove', (e) => this.dragTo(e))
    this.root.addEventListener('pointerup', (e) => this.endDrag(e, true))
    this.root.addEventListener('pointercancel', (e) => this.endDrag(e, false))
    this.root.addEventListener('lostpointercapture', (e) => this.endDrag(e, false))
  }
  private reveal() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      const current = this.session.active && this.elements.get(this.session.active)?.row
      if (!current || this.drag?.active) return
      const view = this.root.getBoundingClientRect()
      const item = current.getBoundingClientRect()
      if (item.left < view.left) this.root.scrollLeft += item.left - view.left
      else if (item.right > view.right) this.root.scrollLeft += item.right - view.right
    })
  }
  private select(tab: Tab) {
    this.session.activate(tab)
    if (!tab.deferred && !this.session.navigating) this.actions.focus()
  }
  private dragTo(e: PointerEvent) {
    const drag = this.drag
    if (!drag || drag.id !== e.pointerId || !e.buttons) return
    if (!drag.active && Math.abs(e.clientX - drag.start) < 6) return
    drag.active = true
    this.suppress = true
    this.root.classList.add('moving')
    const area = this.root.getBoundingClientRect()
    if (e.clientX < area.left + 20) this.root.scrollLeft -= 14
    if (e.clientX > area.right - 20) this.root.scrollLeft += 14
    const order = this.session.tabs
    const at = order.indexOf(drag.tab)
    let over = 0
    for (const [i, tab] of order.entries()) {
      const row = this.elements.get(tab)!.row
      const r = row.getBoundingClientRect()
      if (e.clientX >= r.left + r.width / 2) over = i + 1
    }
    if (over > at) over--
    drag.over = Math.max(0, Math.min(order.length - 1, over))
    this.elements.forEach(({ row }, tab) => {
      row.classList.toggle('moving-tab', tab === drag.tab)
      const mark = order[drag.over] === tab
      row.classList.toggle('drop-after', mark && drag.over > at)
      row.classList.toggle('drop-before', mark && drag.over < at)
    })
  }
  private endDrag(e: PointerEvent, drop: boolean) {
    const d = this.drag
    if (!d || d.id !== e.pointerId) return
    this.drag = undefined
    if (d.active) {
      this.root.classList.remove('moving')
      this.elements.forEach(({ row }) => row.classList.remove('moving-tab', 'drop-before', 'drop-after'))
      if (drop) this.session.reorder(d.tab, d.over)
    }
  }
  private make(tab: Tab): Parts {
    const row = el('div', 'tab')
    const name = el('span')
    const trigger = browser ? name : row
    trigger.setAttribute('role', browser ? 'button' : 'tab')
    const close = btn(tr('关闭'), X, undefined, browser ? 'Delete' : 'Ctrl + W', '', 'close-tab', 14)
    close.tabIndex = -1
    close.onclick = (e) => {
      e.stopPropagation()
      run(() => this.session.close(tab))
    }
    close.onpointerdown = (e) => e.stopPropagation()
    row.append(icon(FileText, 15), name, close)
    row.onpointerdown = (e) => {
      this.suppress = false
      if (e.button !== 0) return
      if (e.pointerType === 'mouse') {
        e.preventDefault()
        this.drag = {
          id: e.pointerId,
          tab,
          start: e.clientX,
          over: this.session.tabs.indexOf(tab),
          active: false,
        }
        row.setPointerCapture(e.pointerId)
      }
    }
    row.onclick = (e) => {
      if (e.detail && this.suppress) {
        this.suppress = false
        return
      }
      this.select(tab)
    }
    row.onauxclick = (e) => {
      if (e.button === 1) run(() => this.session.close(tab))
    }
    row.onkeydown = (e) => {
      if (e.target !== trigger || e.isComposing) return
      const all = this.session.tabs,
        i = all.indexOf(tab)
      if (e.key === 'Enter' || e.key === ' ') this.select(tab)
      else if (e.key === 'Delete') run(() => this.session.close(tab))
      else if (['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        const offset = e.key === 'ArrowLeft' ? -1 : 1
        const index =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? all.length - 1
              : (i + offset + all.length) % all.length
        if (e.shiftKey) this.session.reorder(tab, index)
        else this.elements.get(all[index])?.trigger.focus()
      } else return
      e.preventDefault()
    }
    row.ondblclick = (e) => {
      if (tab.path && !close.contains(e.target as Node))
        run(() => this.actions.rename(tab.path!, tab.name))
    }
    row.oncontextmenu = (e) => {
      e.preventDefault()
      const { tabs } = this.session
      const i = tabs.indexOf(tab)
      const items: Items = [
        {
          name: tr('保存'),
          glyph: Save,
          keys: 'Ctrl S',
          fn: () => this.session.save(tab),
          disabled: tab.deferred,
        },
        {
          name: tr('另存为'),
          glyph: SaveAll,
          keys: 'Ctrl Shift S',
          fn: () => this.session.save(tab, true),
        },
        ...(tab.path
          ? this.actions.fileItems({ name: tab.name, path: tab.path, isDir: false }).slice(1)
          : []),
      ]
      if (tabs.length > 1)
        items.push(
          null,
          {
            name: tr('向左移动'),
            glyph: ArrowLeft,
            disabled: i === 0,
            fn: () => this.session.reorder(tab, i - 1),
          },
          {
            name: tr('向右移动'),
            glyph: ArrowRight,
            disabled: i === tabs.length - 1,
            fn: () => this.session.reorder(tab, i + 1),
          },
        )
      items.push(
        null,
        {
          name: tr('关闭标签页'),
          glyph: X,
          keys: browser ? 'Delete' : 'Ctrl W',
          fn: () => this.session.close(tab),
        },
        tabs.length > 1 && {
          name: tr('关闭其他标签页'),
          fn: async () => {
            for (const other of tabs.slice())
              if (other !== tab) {
                await this.session.close(other)
                if (this.session.tabs.includes(other)) break
              }
          },
        },
        this.session.canReopen && {
          name: tr('重新打开关闭的文稿'),
          glyph: Undo2,
          keys: browser ? '' : 'Ctrl Shift T',
          fn: () => this.session.reopen(),
        },
      )
      menu({ x: e.clientX, y: e.clientY }, items)
    }
    return { row, trigger, name, close, loading: false }
  }
  list() {
    palette(
      tr('切换标签页'),
      this.session.tabs.map((tab) => ({
        name: tab.name,
        detail: tab.path ?? tr('未命名文稿'),
        glyph: dirty(tab) ? FilePenLine : FileText,
        active: tab === this.session.active,
        checked: tab === this.session.active,
        fn: () => this.select(tab),
      })),
    )
  }
  update() {
    const { tabs, active } = this.session
    const translated = this.locale !== getLocale()
    this.locale = getLocale()
    const attached = new Set(tabs)
    for (const [tab, item] of this.elements) {
      if (!attached.has(tab)) {
        item.row.remove()
        this.elements.delete(tab)
      }
    }
    this.overview.hidden = tabs.length < 2
    label(this.overview, tr('所有标签页'), String(tabs.length))
    for (let i = 0; i < tabs.length; i++) {
      const tab = tabs[i],
        current = tab === active
      let item = this.elements.get(tab)
      if (!item) {
        item = this.make(tab)
        this.elements.set(tab, item)
      }
      const { row, name, close, trigger } = item
      if (row !== this.root.children[i]) this.root.insertBefore(row, this.root.children[i] ?? null)
      const caption = tabLabel(tab.name)
      if (translated || name.textContent !== caption || row.title !== (tab.path || tab.name)) {
        name.textContent = caption
        label(close, tr('关闭 {name}', { name: tab.name }), browser ? 'Delete' : 'Ctrl + W')
      }
      const saving = dirty(tab)
      if (item.loading !== !!tab.loading) {
        item.loading = !!tab.loading
        row.firstElementChild!.replaceWith(icon(item.loading ? Loader : FileText, 15))
        row.setAttribute('aria-busy', String(item.loading))
      }
      row.title = tab.path || tab.name
      trigger.setAttribute('aria-label', tab.name + (saving ? tr('，未保存') : ''))
      trigger.tabIndex = current || (!active && i === 0) ? 0 : -1
      trigger.setAttribute(browser ? 'aria-pressed' : 'aria-selected', String(current))
      if (browser) close.tabIndex = current ? 0 : -1
      row.classList.toggle('current', current)
      row.classList.toggle('deferred', !!tab.deferred)
      close.classList.toggle('dirty', saving)
    }
    this.reveal()
  }
}

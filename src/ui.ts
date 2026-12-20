import { t as tr } from './i18n'
import { hint, isPreedit } from './keyboard'
import { createElement, type IconNode, X, Check, CircleAlert, ChevronRight, Search } from 'lucide'

export const $ = <T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document) =>
  root.querySelector<T>(selector)!
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, classes = '', text?: string) {
  const node = document.createElement(tag)
  if (classes) node.className = classes
  if (text !== undefined) node.textContent = text
  return node
}
export function icon(data: IconNode, size = 17) {
  return createElement(data, { width: size, height: size, 'stroke-width': 1.7, 'aria-hidden': 'true' })
}

export type Fn = () => unknown
export function run(fn: Fn) {
  try {
    Promise.resolve(fn()).catch(report)
  } catch (e) {
    report(e)
  }
}
export function notify(message: string, error = false) {
  const toast = el('div', 'toast' + (error ? ' error' : ''))
  toast.append(icon(error ? CircleAlert : Check), el('span', '', message))
  toast.onclick = () => toast.remove()
  const active = document.querySelector<HTMLDialogElement>('dialog[open]:last-of-type')
  if (active) {
    active.querySelector('.dialog-toast')?.remove()
    toast.classList.add('dialog-toast')
    toast.setAttribute('role', 'status')
    active.append(toast)
  } else $('#notifications').replaceChildren(toast)
  setTimeout(() => toast.remove(), error ? 5500 : 2500)
}
export function report(err: unknown) {
  console.error(err)
  notify(tr(err instanceof Error ? err.message : String(err)), true)
}
export function label(btn: HTMLElement, text: string, keys = '') {
  btn.setAttribute('aria-label', text)
  btn.dataset.hint = text + (keys ? '    ' + hint(keys) : '')
}
export function btn(name: string, glyph?: IconNode, fn?: Fn, keys = '', text = '', cls = '', size = 17) {
  const b = el('button', cls)
  b.type = 'button'
  label(b, name, keys)
  if (glyph) b.append(icon(glyph, size))
  if (text) b.append(el('span', '', text))
  if (fn) b.onclick = () => run(fn)
  return b
}
// Fixed shell controls live as long as the window. Rebuild just their labels
// on a language change. Menus and dialogs translate when they are opened.
const controls: Array<() => void> = []
export function fixedButton(
  name: string,
  glyph?: IconNode,
  fn?: Fn,
  keys = '',
  text = '',
  cls = '',
  size = 17,
) {
  const button = btn(tr(name), glyph, fn, keys, tr(text), cls, size)
  const span = text ? button.querySelector('span') : null
  controls.push(() => {
    label(button, tr(name), keys)
    if (span) span.textContent = tr(text)
  })
  return button
}
export function translateShell() {
  for (const node of document.querySelectorAll<HTMLElement>('[data-label]'))
    node.setAttribute('aria-label', tr(node.dataset.label!))
  for (const update of controls) update()
}
export function sep() {
  return el('div', 'sep')
}
export function spacer() {
  return el('div', 'spacer')
}

export interface Action {
  name: string
  glyph?: IconNode
  keys?: string
  fn: Fn
  detail?: string
  checked?: boolean
  danger?: boolean
  active?: boolean
  disabled?: boolean
  keyword?: string
}
export type Items = Array<Action | null | false | undefined>
export type Anchor = HTMLElement | { x: number; y: number }
let pop: HTMLElement | undefined, cleanup: Fn | undefined, trigger: HTMLElement | undefined
let captured: ((ev: KeyboardEvent) => void) | undefined
export function dismiss() {
  if (!pop) return
  pop.remove()
  pop = undefined
  trigger?.classList.remove('popped')
  trigger = undefined
  captured = undefined
  const cb = cleanup
  cleanup = undefined
  cb?.()
}
export function popup(anchor: Anchor, body: HTMLElement, onClose?: Fn) {
  if (trigger && anchor === trigger) {
    dismiss()
    return false
  }
  dismiss()
  pop = body
  cleanup = onClose
  if (anchor instanceof HTMLElement) {
    trigger = anchor
    trigger.classList.add('popped')
  }
  const bounds =
    anchor instanceof HTMLElement
      ? anchor.getBoundingClientRect()
      : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y }
  body.classList.add('popover')
  document.body.append(body)
  const w = body.offsetWidth,
    h = body.offsetHeight
  const x = bounds.left + w > window.innerWidth - 10 ? Math.max(8, bounds.right - w) : bounds.left
  const y =
    bounds.bottom + h > window.innerHeight - 14 ? Math.max(8, bounds.top - h - 5) : bounds.bottom + 5
  body.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, x)) + 'px'
  body.style.top = Math.min(window.innerHeight - h - 8, y) + 'px'
  return true
}

function row(item: Action, close: Fn) {
  const b = el('button', 'option')
  b.type = 'button'
  b.setAttribute('role', 'menuitem')
  if (item.glyph) b.append(icon(item.glyph))
  const description = el('span', 'option-text', item.name)
  if (item.detail) description.append(el('small', '', item.detail))
  b.append(description, spacer())
  if (item.checked) b.append(icon(Check, 15))
  if (item.keys) b.append(el('kbd', '', hint(item.keys)))
  if (item.active) b.classList.add('active')
  if (item.danger) b.classList.add('danger')
  if (item.disabled) b.disabled = true
  b.onclick = () => {
    close()
    run(item.fn)
  }
  return b
}

function keyList(body: HTMLElement, target?: HTMLInputElement) {
  let current = -1
  const select = (idx: number, scroll = true) => {
    const rows = Array.from(body.querySelectorAll<HTMLButtonElement>('button.option:enabled'))
    for (const r of rows) r.classList.remove('pointed')
    if (!rows.length) return
    current = (idx + rows.length) % rows.length
    rows[current].classList.add('pointed')
    if (scroll) rows[current].scrollIntoView({ block: 'nearest' })
  }
  body.onmousemove = (e) => {
    const r = (e.target as Element).closest<HTMLButtonElement>('button.option:enabled')
    if (r)
      select(
        Array.from(body.querySelectorAll<HTMLButtonElement>('button.option:enabled')).indexOf(r),
        false,
      )
  }
  const key = (e: KeyboardEvent) => {
    if (isPreedit(e)) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (current < 0) select(e.key === 'ArrowDown' ? 0 : -1)
      else select(current + (e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Enter' && current !== -1) {
      body.querySelector<HTMLButtonElement>('button.pointed')?.click()
    } else return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  if (target) target.onkeydown = key
  else captured = key
  return select
}
export function menu(anchor: Anchor, items: Items, cls = '', initial = false, onClose?: Fn) {
  const list = el('div', 'menu ' + cls)
  list.setAttribute('role', 'menu')
  list.onmousedown = (e) => e.preventDefault()
  for (const item of items) {
    if (item === null) list.append(el('hr'))
    else if (item) list.append(row(item, dismiss))
  }
  if (popup(anchor, list, onClose)) {
    const select = keyList(list)
    if (initial) select(0)
  }
}
export function bindPop(
  name: string,
  glyph: IconNode | undefined,
  items: () => Items,
  keys = '',
  text = '',
  cls = '',
) {
  const b = fixedButton(name, glyph, undefined, keys, text, cls)
  b.setAttribute('aria-haspopup', 'menu')
  b.onclick = () => menu(b, items(), cls === 'app-menu' ? 'app-options' : '')
  return b
}
export function keyPopup(e: KeyboardEvent) {
  if (!pop || isPreedit(e)) return false
  if (e.key === 'Escape' || e.key === 'Tab') {
    dismiss()
    e.preventDefault()
    return true
  }
  captured?.(e)
  return e.defaultPrevented
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (pop && !pop.contains(e.target as Node) && !trigger?.contains(e.target as Node)) dismiss()
  },
  true,
)
window.addEventListener('resize', dismiss)
window.addEventListener('blur', dismiss)
document.addEventListener(
  'wheel',
  (e) => {
    if (pop && !pop.contains(e.target as Node)) dismiss()
  },
  { capture: true, passive: true },
)

export function dialog(title: string, cls = '', onDismiss?: () => void) {
  dismiss()
  const root = el('dialog', cls)
  const close = () => {
    root.close()
    onDismiss?.()
  }
  if (onDismiss)
    root.oncancel = (event) => {
      event.preventDefault()
      close()
    }
  root.setAttribute('aria-label', title)
  if (title) {
    const head = el('header', 'dialog-head')
    head.append(el('h2', '', title), spacer(), btn(tr('关闭'), X, close))
    root.append(head)
  }
  const content = el('div', 'dialog-content')
  root.append(content)
  root.onclose = () => root.remove()
  root.addEventListener('click', (e) => {
    if (e.target !== root) return
    const r = root.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close()
  })
  document.body.append(root)
  return { root, content, close, show: () => root.showModal() }
}
export function confirmChoice(title: string, message: string, options: string[], danger = -1) {
  return new Promise<number>((resolve) => {
    const { root, content, show } = dialog(title, 'confirm')
    const foot = el('footer', 'buttons')
    for (const [index, name] of options.entries()) {
      const b = el(
        'button',
        index === danger ? 'destructive' : index === 0 ? 'primary' : 'secondary',
        name,
      )
      b.onclick = () => root.close(String(index))
      if (index === (danger === 0 ? options.length - 1 : 0)) b.autofocus = true
      if (danger > 0 && index === danger) b.classList.add('discard')
      foot.prepend(b)
    }
    content.append(el('p', '', message), foot)
    root.addEventListener('close', () => resolve(root.returnValue === '' ? -1 : +root.returnValue))
    show()
  })
}
export function inputDialog(title: string, initial: string, action = tr('确定'), hint = '') {
  return new Promise<string | null>((resolve) => {
    const { root, content, show, close } = dialog(title, 'confirm')
    const input = el('input', 'field')
    input.value = initial
    input.placeholder = hint
    input.autofocus = true
    input.setAttribute('aria-label', title)
    const foot = el('footer', 'buttons')
    const ok = () => {
      if (input.value.trim()) root.close(input.value.trim())
    }
    foot.append(
      btn(tr('取消'), undefined, close, '', tr('取消'), 'secondary'),
      btn(action, undefined, ok, '', action, 'primary'),
    )
    content.append(input, foot)
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && !isPreedit(e)) ok()
    }
    root.addEventListener('close', () => resolve(root.returnValue || null))
    show()
    input.select()
  })
}
export function palette(placeholder: string, items: Action[], prefix = false) {
  const { root, content, show, close } = dialog('', 'palette')
  root.setAttribute('aria-label', placeholder)
  const head = el('header')
  const input = el('input')
  input.autofocus = true
  input.placeholder = placeholder
  input.setAttribute('aria-label', placeholder)
  head.append(icon(prefix ? ChevronRight : Search, 20), input, el('kbd', '', 'Esc'))
  const list = el('div', 'results')
  list.setAttribute('role', 'menu')
  content.append(head, list)
  const select = keyList(list, input)
  const render = () => {
    const query = input.value.toLocaleLowerCase().trim().split(/\s+/)
    const filtered = items.filter((item) =>
      query.every((q) =>
        [item.name, item.keyword, item.detail, item.keys].join(' ').toLocaleLowerCase().includes(q),
      ),
    )
    list.replaceChildren(...filtered.slice(0, 90).map((it) => row(it, close)))
    if (!filtered.length) list.append(el('div', 'empty', tr('没有匹配的结果')))
    select(0)
  }
  input.oninput = render
  show()
  render()
  return () => {
    if (root.open) render()
  }
}
let hintTimer = 0
const tip = el('div', 'tooltip')
function hideTip() {
  clearTimeout(hintTimer)
  tip.remove()
}
document.addEventListener('mouseover', (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-hint]')
  if (!target || target.contains(e.relatedTarget as Node | null)) return
  hideTip()
  hintTimer = window.setTimeout(() => {
    if (!target.isConnected || !target.matches(':hover') || pop) return
    tip.textContent = target.dataset.hint!
    const r = target.getBoundingClientRect()
    ;(target.closest('dialog') || document.body).append(tip)
    const rect =
      tip.parentElement === document.body
        ? { left: 0, top: 0 }
        : tip.parentElement!.getBoundingClientRect()
    tip.style.left =
      Math.max(6, Math.min(innerWidth - tip.offsetWidth - 6, (r.left + r.right - tip.offsetWidth) / 2)) -
      rect.left +
      'px'
    tip.style.top =
      (r.bottom + 40 > innerHeight ? r.top - tip.offsetHeight - 6 : r.bottom + 6) - rect.top + 'px'
  }, 520)
})
document.addEventListener('mouseout', hideTip)
document.addEventListener('pointerdown', hideTip)
document.addEventListener('keydown', hideTip)

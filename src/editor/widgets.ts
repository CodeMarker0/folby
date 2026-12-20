import { getLocale, t } from '../i18n'
import { WidgetType, type EditorView } from '@codemirror/view'
import { Check, Copy, Eye, FileSliders, ImageOff, createElement } from 'lucide'
import { isDiagramLanguage } from '../diagrams'
import { previewDiagram } from './diagram'
import { iconButton } from './dom'
import type { EditorOptions } from './types'

import { hint } from '../keyboard'

abstract class LocalizedWidget extends WidgetType {
  readonly locale = getLocale()
  eq(other: this) {
    return this.locale === other.locale && this.matches(other)
  }
  matches(_other: this) {
    return true
  }
}

function edit(view: EditorView, anchor: number, head = anchor) {
  view.dispatch({ selection: { anchor, head }, scrollIntoView: true, userEvent: 'select.pointer' })
  view.focus()
}

// Widget positions move as text is inserted above them. Resolve on click so
// unchanged widgets, especially images and checkboxes, can retain their DOM.
function reveal(el: HTMLElement, view: EditorView, offset: number, length = 0) {
  el.title = t('点击编辑 Markdown')
  el.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const position = view.posAtDOM(el) + offset
    edit(view, position, position + length)
  })
}

export class RuleWidget extends LocalizedWidget {
  toDOM(view: EditorView) {
    const el = document.createElement('span')
    el.className = 'qy-rule'
    el.setAttribute('role', 'separator')
    reveal(el, view, 1)
    return el
  }
}

export class MetadataWidget extends LocalizedWidget {
  toDOM(view: EditorView) {
    const el = document.createElement('div')
    el.className = 'qy-metadata'
    el.append(createElement(FileSliders, { width: 14, height: 14 }), t('文档属性'))
    reveal(el, view, 4)
    return el
  }
}

export class BulletWidget extends LocalizedWidget {
  constructor(readonly label: string) {
    super()
  }
  matches(other: this) {
    return other.label === this.label
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span')
    el.className = this.label ? 'qy-number' : 'qy-dot'
    el.textContent = this.label
    reveal(el, view, this.label.length || 1)
    return el
  }
}

export class TaskWidget extends LocalizedWidget {
  constructor(
    readonly offset: number,
    readonly checked: boolean,
    readonly readOnly: boolean,
  ) {
    super()
  }
  matches(other: this) {
    return (
      other.offset === this.offset && other.checked === this.checked && other.readOnly === this.readOnly
    )
  }
  toDOM(view: EditorView) {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'qy-task'
    el.tabIndex = -1
    el.setAttribute('role', 'checkbox')
    el.setAttribute('aria-checked', String(this.checked))
    el.setAttribute('aria-label', this.checked ? t('标记为未完成') : t('标记为已完成'))
    el.disabled = view.state.readOnly
    if (this.checked) el.append(createElement(Check, { width: 14, height: 14, 'stroke-width': 2.5 }))
    el.onmousedown = (event) => event.preventDefault()
    el.onclick = (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (view.state.readOnly) return
      const pos = view.posAtDOM(el) + this.offset + 1
      view.dispatch({
        changes: { from: pos, to: pos + 1, insert: this.checked ? ' ' : 'x' },
        userEvent: 'input.task',
      })
    }
    return el
  }
}

export class CodeHeader extends LocalizedWidget {
  constructor(
    readonly info: string,
    readonly width: number,
    readonly length: number,
    readonly closed: boolean,
  ) {
    super()
  }
  matches(other: this) {
    return (
      this.info === other.info &&
      this.width === other.width &&
      this.length === other.length &&
      this.closed === other.closed
    )
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span')
    el.className = 'qy-code-header'
    const label = document.createElement('span')
    label.textContent = this.info || t('纯文本')
    reveal(label, view, this.width - this.info.length, this.info.length)
    const copy = iconButton(Copy, t('复制代码'), async () => {
      try {
        const pos = view.posAtDOM(el)
        const first = view.state.doc.lineAt(pos)
        const end = this.closed ? view.state.doc.lineAt(pos + this.length).from - 1 : pos + this.length
        await navigator.clipboard.writeText(
          view.state.sliceDoc(first.to + 1, Math.max(first.to + 1, end)),
        )
        copy.replaceChildren(createElement(Check, { width: 14, height: 14 }))
        setTimeout(() => copy.replaceChildren(createElement(Copy, { width: 14, height: 14 })), 1600)
      } catch {
        copy.title = t('复制失败，可选中后按 {keys}', { keys: hint('Ctrl + C') })
      }
    })
    el.append(label)
    if (this.closed && isDiagramLanguage(this.info))
      el.append(iconButton(Eye, t('预览图表'), () => previewDiagram(view)))
    el.append(copy)
    return el
  }
}

const imageLifetimes = new WeakMap<HTMLElement, AbortController>()
const imageRefreshers = new WeakMap<HTMLElement, () => void>()
export function refreshVisibleImages(view: EditorView, source: string) {
  for (const box of view.contentDOM.querySelectorAll<HTMLElement>('.qy-image[data-qy-src]')) {
    if (box.dataset.qySrc === source) imageRefreshers.get(box)?.()
  }
}
export class ImageWidget extends LocalizedWidget {
  destroy(dom: HTMLElement) {
    imageLifetimes.get(dom)?.abort()
    imageLifetimes.delete(dom)
    imageRefreshers.delete(dom)
  }
  constructor(
    readonly source: string,
    readonly alt: string,
    readonly offset: number,
    readonly resolver: EditorOptions['resolveImage'],
  ) {
    super()
  }
  matches(other: this) {
    return (
      this.source === other.source &&
      this.alt === other.alt &&
      this.offset === other.offset &&
      this.resolver === other.resolver
    )
  }
  toDOM(view: EditorView) {
    const box = document.createElement('span')
    box.className = 'qy-image'
    if (this.source.length <= 4096) box.dataset.qySrc = this.source
    reveal(box, view, this.offset)
    const refresh = () => this.load(box, view)
    imageRefreshers.set(box, refresh)
    refresh()
    return box
  }
  private load(box: HTMLElement, view: EditorView) {
    imageLifetimes.get(box)?.abort()
    box.classList.remove('qy-image-error')
    const lifetime = new AbortController()
    imageLifetimes.set(box, lifetime)
    const img = document.createElement('img')
    img.alt = this.alt
    img.draggable = false
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    box.replaceChildren(img)
    const fail = () => {
      if (lifetime.signal.aborted) return
      box.classList.add('qy-image-error')
      box.replaceChildren(
        createElement(ImageOff, { width: 16, height: 16 }),
        this.alt || t('图片未载入'),
      )
      view.requestMeasure()
    }
    img.onerror = fail
    img.onload = () => {
      if (!lifetime.signal.aborted) view.requestMeasure()
    }
    // Always go through the shell's local-path and remote-image policy.
    Promise.resolve()
      .then(() => (lifetime.signal.aborted ? '' : this.resolver?.(this.source, lifetime.signal)))
      .then((url) => {
        if (lifetime.signal.aborted || !box.isConnected) return
        if (url) img.src = url
        else fail()
      })
      .catch(fail)
  }
}

export class FormulaWidget extends LocalizedWidget {
  constructor(
    readonly formula: string,
    readonly offset: number,
    readonly display: boolean,
  ) {
    super()
  }
  matches(other: this) {
    return (
      this.formula === other.formula && this.offset === other.offset && this.display === other.display
    )
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.display ? 'div' : 'span')
    el.className = this.display ? 'qy-math qy-math-block' : 'qy-math'
    el.textContent = this.formula
    reveal(el, view, this.offset)
    void Promise.all([import('katex'), import('katex/dist/katex.min.css')])
      .then(([{ default: katex }]) => {
        if (!el.isConnected) return
        if (this.formula.length > 32768) throw new Error(t('公式过长'))
        katex.render(this.formula, el, {
          displayMode: this.display,
          strict: 'ignore',
          throwOnError: true,
          trust: false,
          maxExpand: 500,
          maxSize: 30,
        })
        view.requestMeasure()
      })
      .catch(() => {
        el.title = this.formula.length > 32768 ? t('公式过长') : t('无法显示公式，点击编辑')
        el.classList.add('qy-formula-error')
        el.textContent = this.formula
        view.requestMeasure()
      })
    return el
  }
}

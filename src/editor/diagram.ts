import { WidgetType, type EditorView } from '@codemirror/view'
import { StateEffect } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import { CodeXml, RefreshCw, Maximize2, X, Minus, Plus, Scan } from 'lucide'
import { renderDiagram, DiagramError, type DiagramTheme, isDiagramLanguage, limits } from '../diagrams'
import { getLocale, t } from '../i18n'
import { iconButton } from './dom'
import { editorOptions } from './types'

const lifetime = new WeakMap<HTMLElement, AbortController>()
export const showRenderedDiagram = StateEffect.define<null>()

export function previewDiagram(view: EditorView) {
  const { state } = view
  if (state.facet(editorOptions).source || !state.selection.main.empty) return false
  const { head } = state.selection.main
  const side = state.doc.lineAt(head).from === head ? 1 : -1
  for (let node: SyntaxNode | null = syntaxTree(state).resolve(head, side); node; node = node.parent) {
    if (node.name !== 'FencedCode') continue
    const info = node.getChild('CodeInfo'),
      close = node.lastChild
    if (
      !info ||
      !isDiagramLanguage(state.sliceDoc(info.from, info.to)) ||
      close?.name !== 'CodeMark' ||
      close.from === node.from
    )
      return false
    const first = state.doc.lineAt(node.from)
    const last = state.doc.lineAt(node.to)
    if (last.from - first.to - 2 > limits.maxSourceLength) return false
    // Returning to a final fence must never insert a newline into the file.
    const anchor = last.to < state.doc.length ? last.to + 1 : Math.max(0, first.from - 1)
    if (first.from === 0 && last.to === state.doc.length) view.contentDOM.blur()
    view.dispatch({ selection: { anchor }, effects: showRenderedDiagram.of(null), scrollIntoView: true })
    return true
  }
  return false
}

function zoom(view: EditorView, container: HTMLElement, source: HTMLImageElement) {
  const dialog = document.createElement('dialog')
  dialog.className = 'qy-diagram-dialog'
  dialog.setAttribute('aria-label', t('Mermaid 图表'))
  const header = document.createElement('header')
  const title = document.createElement('strong')
  title.textContent = t('Mermaid 图表')
  const stage = document.createElement('div')
  stage.className = 'qy-diagram-stage'
  const image = source.cloneNode() as HTMLImageElement
  image.draggable = false
  const label = document.createElement('output')
  label.setAttribute('aria-live', 'polite')
  let scale = 1
  const fit = () =>
    Math.min(
      (stage.clientWidth - 36) / source.naturalWidth,
      (stage.clientHeight - 36) / source.naturalHeight,
      2.5,
    )
  function resize(value: number, center = false) {
    const x = (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth
    const y = (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight
    scale = Math.max(Math.min(0.1, fit()), Math.min(value, 5))
    image.style.width = Math.max(1, source.naturalWidth * scale) + 'px'
    image.style.height = Math.max(1, source.naturalHeight * scale) + 'px'
    label.value = Math.round(100 * scale) + '%'
    stage.scrollLeft = stage.scrollWidth * (center ? 0.5 : x) - stage.clientWidth / 2
    stage.scrollTop = stage.scrollHeight * (center ? 0.5 : y) - stage.clientHeight / 2
    plus.disabled = scale >= 5
    minus.disabled = scale <= Math.min(0.1, fit())
  }
  const plus = iconButton(Plus, t('放大'), () => resize(scale * 1.25))
  const minus = iconButton(Minus, t('缩小'), () => resize(scale / 1.25))
  const reset = iconButton(Scan, t('适应窗口'), () => resize(fit(), true))
  const close = iconButton(X, t('关闭图表预览'), () => dialog.close())
  header.append(title, minus, label, plus, reset, close)
  stage.append(image)
  dialog.append(header, stage)
  view.dom.append(dialog)
  // Closing fires an asynchronous event. A tab or theme switch can tear
  // down the whole widget before it is delivered.
  const abort = () => {
    dialog.close()
    dialog.remove()
  }
  const signal = lifetime.get(container)?.signal
  signal?.addEventListener('abort', abort, { once: true })
  dialog.onclose = () => {
    signal?.removeEventListener('abort', abort)
    dialog.remove()
  }
  dialog.onkeydown = (event) => {
    if (event.key === '+' || event.key === '=') resize(scale * 1.25)
    else if (event.key === '-') resize(scale / 1.25)
    else if (event.key === '0') resize(fit(), true)
    else return
    event.preventDefault()
  }
  stage.onwheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    resize(scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12))
  }
  stage.onpointerdown = (event) => {
    if (event.button !== 0) return
    const { clientX: x, clientY: y, pointerId } = event
    const { scrollLeft: left, scrollTop: top } = stage
    stage.setPointerCapture(pointerId)
    stage.onpointermove = (move) => {
      if (move.pointerId === pointerId) {
        stage.scrollLeft = left + x - move.clientX
        stage.scrollTop = top + y - move.clientY
      }
    }
    stage.onlostpointercapture = () => {
      stage.onpointermove = null
    }
  }
  dialog.showModal()
  close.focus()
  resize(fit(), true)
}

function failure(error: unknown) {
  if (error instanceof DiagramError) {
    switch (error.code) {
      case 'limit':
        return t('图表超出大小或复杂度限制')
      case 'syntax':
        return t('图表语法有误')
      case 'unsafe':
        return t('图表含有不允许的内容')
      case 'unsupported':
        return t('暂不支持此图表类型')
      case 'timeout':
        return t('图表绘制超时')
    }
  }
  return t('无法绘制图表')
}

export class DiagramWidget extends WidgetType {
  private readonly locale = getLocale()
  private readonly theme: DiagramTheme =
    typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark'
      ? 'dark'
      : 'light'
  constructor(
    readonly source: string,
    readonly offset: number,
    private readonly measuredHeight?: number,
  ) {
    super()
  }
  eq(other: this) {
    return (
      this.locale === other.locale &&
      this.theme === other.theme &&
      this.source === other.source &&
      this.offset === other.offset
    )
  }
  get estimatedHeight() {
    return this.measuredHeight ?? 190
  }
  destroy(dom: HTMLElement) {
    lifetime.get(dom)?.abort()
    lifetime.delete(dom)
  }
  toDOM(view: EditorView) {
    const box = document.createElement('div')
    box.className = 'qy-diagram'
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', t('Mermaid 图表'))
    const edit = () => {
      if (!box.isConnected) return
      const anchor = view.posAtDOM(box) + this.offset
      view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select.pointer' })
      view.focus()
    }
    const head = document.createElement('div')
    head.className = 'qy-diagram-head'
    const name = document.createElement('span')
    name.textContent = 'Mermaid'
    const retry = iconButton(RefreshCw, t('重新绘制'), () => this.draw(view, box, retry, body))
    const body = document.createElement('div')
    body.className = 'qy-diagram-body'
    body.title = t('编辑图表代码')
    body.onclick = edit
    const enlarge = iconButton(Maximize2, t('放大图表'), () => {
      const image = body.querySelector('img')
      if (image) zoom(view, box, image)
    })
    enlarge.classList.add('qy-diagram-enlarge')
    head.append(name, retry, enlarge, iconButton(CodeXml, t('编辑图表代码'), edit))
    box.append(head, body)
    this.draw(view, box, retry, body)
    return box
  }

  private draw(view: EditorView, box: HTMLElement, retry: HTMLButtonElement, body: HTMLElement) {
    this.destroy(box)
    const work = new AbortController()
    const signal = work.signal
    lifetime.set(box, work)
    box.dataset.status = 'loading'
    if (this.measuredHeight) box.style.minHeight = this.measuredHeight + 'px'
    retry.hidden = true
    body.textContent = t('绘制图表中…')
    const fail = (error: unknown) => {
      if (signal.aborted) return
      box.style.minHeight = ''
      box.dataset.status = 'error'
      retry.hidden = false
      const note = document.createElement('div')
      note.role = 'status'
      note.textContent = failure(error)
      const source = document.createElement('pre')
      source.textContent = this.source
      body.replaceChildren(note, source)
      view.requestMeasure()
    }
    // Creating the DOM can be speculative during viewport measurement.
    // Only spend worker time once the widget is attached and still needed.
    queueMicrotask(() => {
      if (signal.aborted || !box.isConnected) return
      void renderDiagram(this.source, { theme: this.theme, signal })
        .then((svg) => {
          if (signal.aborted) return
          const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
          signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true })
          const image = document.createElement('img')
          image.alt = t('Mermaid 图表')
          image.draggable = false
          image.onerror = fail
          image.onload = () => {
            if (signal.aborted) return
            box.style.minHeight = ''
            box.dataset.status = 'ready'
            body.replaceChildren(image)
            view.requestMeasure()
          }
          image.src = url
        })
        .catch(fail)
    })
  }
}

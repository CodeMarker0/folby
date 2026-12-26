import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { imeActive } from './composition'
import { editorOptions } from './types'
import './drag.css'

export type Point = { x: number; y: number }
export type Landing = { line: DOMRect; drop: () => void }
type Gesture = {
  source: HTMLElement
  ghost: () => HTMLElement
  locate: (point: Point) => Landing | undefined
  click?: () => void
  cleanup?: () => void
  horizontal?: HTMLElement
}

// The document, not the DOM node being dragged, owns a gesture. CodeMirror
// may recycle that node when scrolling hundreds of lines to the destination.
export const dragSession = ViewPlugin.fromClass(
  class {
    cancel?: () => void
    update(update: ViewUpdate) {
      if (
        this.cancel &&
        (update.docChanged ||
          update.transactions.some((tr) => tr.reconfigured) ||
          update.state.field(imeActive))
      )
        this.cancel()
    }
    destroy() {
      this.cancel?.()
    }
  },
)

export function motionAllowed() {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function velocity(pos: number, min: number, max: number) {
  const edge = Math.min(42, (max - min) / 4)
  if (pos < min || pos > max) return 0
  return Math.round(Math.max(0, pos - max + edge) * 0.45 - Math.max(0, min + edge - pos) * 0.45)
}

export function startDrag(view: EditorView, down: PointerEvent, gesture: Gesture) {
  const session = view.plugin(dragSession)
  if (
    !session ||
    session.cancel ||
    !down.isPrimary ||
    down.button !== 0 ||
    down.ctrlKey ||
    down.metaKey ||
    down.altKey ||
    down.shiftKey ||
    view.compositionStarted ||
    view.state.field(imeActive) ||
    view.state.readOnly ||
    view.state.facet(editorOptions).source
  )
    return
  down.preventDefault()
  down.stopPropagation()
  if (view.root.activeElement?.matches('textarea[data-qy-preedit]')) return
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  const { source, horizontal } = gesture
  const id = down.pointerId
  let ghost: HTMLElement | undefined
  const guide = document.createElement('div')
  guide.className = 'qy-drop-guide'
  let frame = 0
  let point = { x: down.clientX, y: down.clientY }
  const locate = () => {
    const rect = view.scrollDOM.getBoundingClientRect()
    if (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom)
      return
    return gesture.locate(point)
  }
  function draw() {
    frame = 0
    if (!ghost) return
    const { x, y } = point
    ghost.style.transform = `translate3d(${x + 14}px,${y + 16}px,0)`
    const scroller = horizontal ?? view.scrollDOM
    const box = scroller.getBoundingClientRect()
    const before = horizontal ? scroller.scrollLeft : scroller.scrollTop
    if (horizontal) scroller.scrollLeft += velocity(x, box.left, box.right)
    else scroller.scrollTop += velocity(y, box.top, box.bottom)
    if (before !== (horizontal ? scroller.scrollLeft : scroller.scrollTop))
      frame = requestAnimationFrame(draw)
    const dest = locate()
    guide.hidden = !dest
    ghost.classList.toggle('qy-drag-unavailable', !dest)
    if (!dest) return
    const line = dest.line
    guide.style.transform = `translate3d(${line.left}px,${line.top}px,0)`
    guide.style.width = line.width + 'px'
    guide.style.height = line.height + 'px'
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== id) return
    point = { x: e.clientX, y: e.clientY }
    if (!ghost) {
      if (Math.hypot(point.x - down.clientX, point.y - down.clientY) < 5) return
      ghost = gesture.ghost()
      ghost.classList.add('qy-drag-preview')
      ghost.setAttribute('aria-hidden', 'true')
      guide.hidden = true
      document.body.append(guide, ghost)
      view.dom.classList.add('qy-dragging')
      source.classList.add('qy-drag-origin')
    }
    if (!frame) frame = requestAnimationFrame(draw)
  }
  function cancel() {
    controller.abort()
    session!.cancel = undefined
    cancelAnimationFrame(frame)
    if (view.dom.hasPointerCapture(id)) view.dom.releasePointerCapture(id)
    view.dom.classList.remove('qy-dragging')
    source.classList.remove('qy-drag-origin')
    gesture.cleanup?.()
    guide.remove()
    ghost?.remove()
  }
  session.cancel = cancel
  view.dom.setPointerCapture(id)
  window.addEventListener('pointermove', move, options)
  window.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId !== id) return
      point = { x: e.clientX, y: e.clientY }
      let action
      try {
        action = ghost ? locate()?.drop : gesture.click
      } finally {
        cancel()
      }
      action?.()
    },
    options,
  )
  window.addEventListener(
    'pointercancel',
    (e) => {
      if (e.pointerId === id) cancel()
    },
    options,
  )
  view.dom.addEventListener(
    'lostpointercapture',
    (e) => {
      if (e.pointerId === id && e.target === view.dom) cancel()
    },
    options,
  )
  window.addEventListener('blur', cancel, { signal: controller.signal })
  view.dom.addEventListener('compositionstart', cancel, options)
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
    },
    options,
  )
}

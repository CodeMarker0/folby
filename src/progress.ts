import { Loader, X } from 'lucide'
import { btn, el, icon } from './ui'
import { t } from './i18n'
import type { PublishPhase } from './publish'

const steps: Record<PublishPhase, string> = {
  images: '嵌入图片',
  diagrams: '生成图表',
  render: '排版文稿',
}
let container: HTMLElement | undefined
// Delayed and non-modal. Short operations never flash a progress surface.
// Cancellation remains scoped to the original job even after a tab switch.
export function progress(action: string, name: string, cancelable = false) {
  const controller = new AbortController()
  const card = el('div', 'task-progress')
  const info = el('div', 'progress-copy')
  const caption = el('strong', '', action)
  const detail = el('span', '', name)
  detail.title = name
  const bar = el('progress')
  bar.setAttribute('aria-label', action)
  info.append(caption, detail, bar)
  card.append(icon(Loader, 17), info)
  const cancel = btn(
    t('取消导出'),
    X,
    () => {
      controller.abort()
      cancel.disabled = true
      caption.textContent = t('正在取消…')
    },
    '',
    '',
    '',
    15,
  )
  if (cancelable) card.append(cancel)
  const delay = setTimeout(() => {
    if (!container) {
      container = el('div', 'progress-stack')
      container.setAttribute('role', 'status')
      document.body.append(container)
    }
    container.append(card)
  }, 420)
  return {
    signal: controller.signal,
    onProgress: (phase: PublishPhase, current: number, total: number) => {
      if (controller.signal.aborted || !total) return
      caption.textContent = t(steps[phase]) + ' · ' + Math.floor((current * 100) / total) + '%'
      bar.max = total
      bar.value = current
    },
    close: () => {
      clearTimeout(delay)
      card.remove()
    },
  }
}

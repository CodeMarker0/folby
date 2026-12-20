import { call, desktop } from './host'
import { t as tr } from './i18n'
import { el, run } from './ui'
import { UpdateController, type UpdateStatus } from './updates'
import './update-panel.css'

const stamp = 'folby.update.last'
const controller = new UpdateController({
  check: (download) => call<UpdateStatus>('check_update', { download }),
  install: () => call('install_pending_update'),
  lastCheck: () => {
    try {
      return Number(localStorage.getItem(stamp))
    } catch {
      return 0
    }
  },
  remember: (time) => {
    try {
      localStorage.setItem(stamp, String(time))
    } catch {
      // Storage may be disabled. The in-session timer still works.
    }
  },
})

export function configureUpdates(enabled: boolean) {
  controller.configure(desktop && enabled)
}

export function watchUpdates() {
  if (!desktop) return
  const wake = () => {
    if (!document.hidden) controller.wake()
  }
  window.addEventListener('focus', wake)
  document.addEventListener('visibilitychange', wake)
}

export const finishUpdates = () => controller.afterQuit()

export function updatePanel(root: HTMLDialogElement) {
  const panel = el('div', 'update-panel')
  const label = el('span')
  label.setAttribute('role', 'status')
  const action = el('button', 'secondary')
  action.type = 'button'
  panel.append(label, action)
  const off = controller.observe(() => {
    const s = controller.status
    action.disabled = s.state === 'checking' || s.state === 'ready'
    action.textContent = tr('检查更新')
    switch (s.state) {
      case 'idle':
        label.textContent = tr('从 GitHub Releases 检查正式版。')
        break
      case 'checking':
        label.textContent = tr('正在检查并验证更新…')
        break
      case 'available':
        label.textContent = tr('发现新版本 {version}', { version: s.version })
        action.textContent = tr('下载更新')
        break
      case 'manual':
        label.textContent = tr('发现新版本 {version}', { version: s.version })
        action.textContent = tr('查看下载')
        break
      case 'ready':
        label.textContent = tr('已验证 {version}，将在正常退出后安装。', { version: s.version })
        action.textContent = tr('准备就绪')
        break
      case 'current':
        label.textContent = tr('已是最新版本。')
        break
      case 'failed':
        label.textContent = tr('无法检查或验证更新，请稍后重试。')
        action.textContent = tr('重试')
    }
  })
  root.addEventListener('close', off, { once: true })
  action.onclick = () => {
    const s = controller.status
    if (s.state === 'manual')
      run(() => call('browse', { href: 'https://github.com/CodeMarker0/folby/releases/latest' }))
    else if (s.state === 'available') void controller.check(true)
    else void controller.check()
  }
  return panel
}

import { call, desktop } from './host'
import { ArrowDownToLine } from 'lucide'
import { t as tr } from './i18n'
import { el, run, type Action } from './ui'
import { UpdateController, type UpdateStatus } from './updates'
import './update-panel.css'

const stamp = 'folby.update.last'
export const storeBuild = import.meta.env.MODE === 'store'
const controller = new UpdateController({
  check: (download) => call<UpdateStatus>('check_update', { download }),
  restore: () => call<UpdateStatus | null>('restore_pending_update'),
  install: async (version) => {
    try {
      await call('install_pending_update', { version })
    } catch {
      // Saving and draft disposal are already complete. Report the failure on next launch.
      try {
        localStorage.setItem('folby.update.failed', '1')
      } catch {}
    }
  },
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
  controller.configure(desktop && !storeBuild && enabled)
}

let requestInstall: (version: string) => Promise<void>

export function watchUpdates(button: HTMLElement, install: typeof requestInstall) {
  if (storeBuild) return
  requestInstall = install
  controller.observe(() => button.classList.toggle('update-ready', controller.status.state === 'ready'))
  if (!desktop) return
  void controller.restore()
  const wake = () => {
    if (!document.hidden) controller.wake()
  }
  window.addEventListener('focus', wake)
  document.addEventListener('visibilitychange', wake)
}

export function installAction(): Action | undefined {
  const s = controller.status
  if (s.state === 'ready')
    return {
      name: tr('安装更新') + ' ' + s.version,
      glyph: ArrowDownToLine,
      fn: () => requestInstall(s.version),
    }
}

export const stopUpdates = () => controller.stop()
export const installUpdate = (version: string, prepare: () => Promise<boolean>) =>
  controller.install(version, prepare)

export function updatePanel(root: HTMLDialogElement) {
  if (storeBuild) return el('small', '', 'Microsoft Store')
  const panel = el('div', 'update-panel')
  const label = el('span')
  label.setAttribute('role', 'status')
  const action = el('button', 'secondary')
  action.type = 'button'
  panel.append(label, action)
  const off = controller.observe(() => {
    const s = controller.status
    action.disabled = s.state === 'checking'
    action.textContent = tr('检查更新')
    switch (s.state) {
      case 'idle':
        label.textContent = 'GitHub Releases'
        break
      case 'checking':
        label.textContent = tr('正在检查更新…')
        break
      case 'available':
      case 'manual':
        label.textContent = tr('发现新版本 {version}', { version: s.version })
        action.textContent = s.state === 'manual' ? tr('查看下载') : tr('下载更新')
        break
      case 'ready':
        label.textContent = tr('已下载 {version}', { version: s.version })
        action.textContent = tr('安装更新')
        break
      case 'current':
        label.textContent = tr('已是最新版本。')
        break
      case 'failed':
        label.textContent = tr('无法检查或验证更新')
        action.textContent = tr('重试')
    }
  })
  root.addEventListener('close', off, { once: true })
  action.onclick = (event) => {
    const s = controller.status
    if (s.state === 'ready') {
      // A double-click on Download can land on Install when a cached check completes.
      if (!root.open || event.detail > 1) return
      root.close()
      run(() => requestInstall(s.version))
    } else if (s.state === 'manual')
      run(() => call('browse', { href: 'https://github.com/CodeMarker0/folby/releases/latest' }))
    else if (s.state === 'available') void controller.check(true)
    else void controller.check()
  }
  return panel
}

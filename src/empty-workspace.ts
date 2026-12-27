import { ChevronRight, FilePlus2, FileText, FolderOpen, Folder, type IconNode } from 'lucide'
import { browser, call } from './host'
import { t } from './i18n'
import { hint } from './keyboard'
import { $, el, icon, run } from './ui'
import type { Entry } from './document'

export class EmptyWorkspace {
  private readonly root = $('#empty-workspace')
  private readonly recent = el('div', 'recent-files')
  private request = 0

  constructor(
    private actions: {
      create: () => void
      open: (path?: string) => unknown
      folder: () => unknown
      recent: () => unknown
    },
  ) {}

  show() {
    const panel = el('div', 'start-panel')
    const logo = el('img')
    logo.src = '/folby.svg'
    logo.alt = ''
    logo.width = logo.height = 64
    panel.append(logo, el('h1', '', 'Folby'))
    const action = (name: string, glyph: IconNode, keys: string, fn: () => unknown) => {
      const button = el('button', 'start-action')
      button.append(icon(glyph, 18), el('span', '', name))
      if (keys) {
        const shortcut = el('kbd', '', hint(keys))
        shortcut.setAttribute('aria-hidden', 'true')
        button.append(shortcut)
      }
      button.onclick = () => run(fn)
      panel.append(button)
    }
    action(t('新建文稿'), FilePlus2, browser ? '' : 'Ctrl + N', this.actions.create)
    action(t('打开文稿'), FolderOpen, browser ? '' : 'Ctrl + O', () => this.actions.open())
    if (!browser) action(t('打开文件夹'), Folder, 'Ctrl + Shift + O', this.actions.folder)

    const heading = el('button', 'recent-heading')
    heading.append(el('span', '', t('最近打开')), icon(ChevronRight, 14))
    heading.onclick = () => run(this.actions.recent)
    panel.append(heading, this.recent)
    const opening = this.root.hidden
    this.root.replaceChildren(panel)
    this.root.hidden = false
    this.root.scrollTop = 0
    if (opening)
      queueMicrotask(() => {
        if (!this.root.hidden && document.activeElement === document.body) this.root.focus()
      })
    this.refresh()
  }

  hide() {
    if (this.root.hidden) return
    this.request++
    this.root.hidden = true
    this.root.replaceChildren()
    this.recent.replaceChildren()
  }

  refresh() {
    if (this.root.hidden) return
    const request = ++this.request
    run(async () => {
      const entries = await call<Entry[]>('get_recent')
      if (request !== this.request) return
      const files = entries.filter((entry) => !entry.isDir).slice(0, 5)
      const rows = files.map(({ name, path }) => {
        const row = el('button', 'recent-file')
        row.title = path
        row.append(icon(FileText, 16), el('span', '', name))
        const folder = path.slice(0, -name.length).replace(/[\\/]$/, '')
        if (folder) {
          const detail = el('small')
          detail.append(el('bdi', '', folder))
          row.append(detail)
        }
        row.onclick = () => run(() => this.actions.open(path))
        return row
      })
      this.recent.replaceChildren(...(rows.length ? rows : [el('p', '', t('此处没有文稿'))]))
    })
  }
}

import { t as tr } from './i18n'
import { fixedButton } from './ui'
import {
  PanelLeft,
  PanelLeftOpen,
  Search,
  FileText,
  Folder,
  FolderOpen,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  Clock3,
  Settings2,
  Sun,
  Moon,
  SquarePen,
  MoreHorizontal,
  FolderInput,
  RefreshCw,
  PencilLine,
  Copy,
  ListTree,
  PanelTopClose,
  FileClock,
  File,
  PanelTopOpen,
} from 'lucide'
import { hint, mac } from './keyboard'
import { Outline } from './outline'
import { sibling } from './sections'
import { ChevronUp, TextSelect } from 'lucide'
import { browser, call } from './host'
import {
  $,
  btn,
  el,
  icon,
  inputDialog,
  menu,
  notify,
  palette,
  report,
  run,
  spacer,
  type Action,
  type Items,
} from './ui'
import { equalPath, fileName, type Entry, type Heading } from './document'
import type { Session } from './session'

export class Sidebar {
  private expanded = new Set<string>()
  private cache = new Map<string, Entry[]>()
  private pageSizes = new Map<string, number>()
  private headings: Heading[] = []
  private collapsed = false
  private rootCollapsed = false
  private outlineView: Outline
  private pending = 0
  private readonly files = el('section', 'files')
  private readonly outline = el('section', 'outline')
  private readonly scroll = el('div', 'side-scroll')
  private readonly outlineList = el('div', 'side-scroll')
  private readonly themeIcon = fixedButton('切换主题', Moon, () => this.actions.theme())
  private readonly closeSide = fixedButton(
    '隐藏侧边栏',
    PanelLeft,
    () => this.toggle(),
    'Ctrl + \\',
    '',
    'panel-toggle',
    17,
  )
  constructor(
    readonly session: Session,
    private actions: {
      open: (path: string) => Promise<void>
      folder: (path?: string) => Promise<void>
      create: () => void
      settings: () => void
      theme: () => void
      jump: (pos: number) => void
      apply: () => void
      leaveFocus: () => void
      history: () => void
      goExamples: () => void
      search: () => void
      section: (heading: Heading, operation: 'select' | 'copy' | -1 | 1) => void
    },
  ) {
    $('#brand').append(this.closeSide)
    $('#left').append(
      fixedButton('显示侧边栏', PanelLeftOpen, () => this.toggle(), 'Ctrl + \\', '', 'panel-toggle'),
    )
    const quick = fixedButton(
      '快速打开',
      Search,
      () => this.quick(),
      'Ctrl + Q',
      '快速打开',
      'quick',
      15,
    )
    quick.append(spacer(), el('kbd', '', hint('Ctrl Q')))
    $('#navigation').append(quick)
    $('#sidebody').append(this.files, this.outline)
    const recent = fixedButton('最近打开', Clock3, () => this.recent(), 'Ctrl + R', '', '', 16)
    const settings = fixedButton(
      '偏好设置',
      Settings2,
      this.actions.settings,
      'Ctrl + ,',
      '设置',
      'config',
      17,
    )
    $('#sidefoot').append(settings, spacer(), recent, this.themeIcon)
    const resize = $('#splitter')
    resize.onpointerdown = (e) => {
      resize.setPointerCapture(e.pointerId)
      resize.classList.add('dragging')
      resize.onpointermove = (ev) => {
        session.settings.sideWidth = Math.round(
          Math.min(innerWidth - 420, 416, Math.max(ev.clientX, 188)),
        )
        document.documentElement.style.setProperty('--side', session.settings.sideWidth + 'px')
      }
    }
    resize.onlostpointercapture = () => {
      resize.classList.remove('dragging')
      resize.onpointermove = null
      session.remember()
    }
    resize.ondblclick = () => {
      session.settings.sideWidth = 242
      this.actions.apply()
    }
    this.outlineView = new Outline(
      this.outlineList,
      (h) => this.actions.jump(h.pos),
      (index, e) => {
        const heading = this.headings[index]
        if (!heading) return
        menu({ x: e.clientX, y: e.clientY }, [
          this.outlineView.folded && {
            name: tr('展开全部标题'),
            glyph: ListTree,
            fn: () => this.outlineView.expandAll(),
          },
          { name: tr('选中本节'), glyph: TextSelect, fn: () => this.actions.section(heading, 'select') },
          {
            name: tr('复制本节 Markdown'),
            glyph: Copy,
            fn: () => this.actions.section(heading, 'copy'),
          },
          null,
          {
            name: tr('上移本节'),
            glyph: ChevronUp,
            disabled: sibling(this.headings, index, -1) < 0,
            fn: () => this.actions.section(heading, -1),
          },
          {
            name: tr('下移本节'),
            glyph: ChevronDown,
            disabled: sibling(this.headings, index, 1) < 0,
            fn: () => this.actions.section(heading, 1),
          },
        ])
      },
    )
    this.outlineHeader()
    this.renderOutline([])
  }
  translate() {
    this.outlineHeader()
    this.outlineView.translate()
    if (this.session.initialized) run(() => this.render())
  }
  toggle() {
    if (document.documentElement.classList.contains('focused')) {
      this.actions.leaveFocus()
      this.session.settings.sidebar = true
    } else this.session.settings.sidebar = !this.session.settings.sidebar
    this.actions.apply()
  }
  updateTheme(dark: boolean) {
    this.themeIcon.replaceChildren(icon(dark ? Sun : Moon))
  }
  async setRoot(path: string, startup = false) {
    if (startup && this.session.skipped) {
      await this.showDeferredRoot()
      return
    }
    const read = call<Entry[]>('list_folder', { path })
    const entries = startup ? await this.session.startupRead(read) : await read
    this.session.settings.root = path
    this.session.remember()
    this.expanded.clear()
    this.cache.clear()
    this.pageSizes.clear()
    this.rootCollapsed = false
    this.cache.set(path, entries)
    await this.render()
  }
  async showDeferredRoot() {
    // Do not probe an interrupted or disconnected volume again until the
    // user expands the saved folder. Preserve its name and the saved grant.
    this.rootCollapsed = !!this.session.settings.root
    this.expanded.clear()
    this.cache.clear()
    this.pageSizes.clear()
    await this.render()
  }
  async refresh() {
    this.cache.clear()
    await this.render()
  }
  private async children(path: string) {
    const cached = this.cache.get(path)
    if (cached) return cached
    const data = await call<Entry[]>('list_folder', { path })
    this.cache.set(path, data)
    return data
  }
  async render() {
    const serial = ++this.pending
    const root = this.session.settings.root
    const label = root ? fileName(root) : tr('工作区')
    const head = el('div', 'section-title')
    const toggle = btn(
      label,
      this.rootCollapsed ? ChevronRight : ChevronDown,
      () => {
        this.rootCollapsed = !this.rootCollapsed
        return this.render()
      },
      '',
      label,
      'root-name',
      14,
    )
    if (root) toggle.title = root
    const others = btn(tr('文件夹选项'), MoreHorizontal, () => menu(others, this.rootMenu(root)))
    head.append(
      toggle,
      spacer(),
      btn(tr('新建文稿'), FilePlus2, this.actions.create, 'Ctrl + N', '', '', 16),
      ...(!browser
        ? [
            btn(
              tr('打开文件夹'),
              FolderOpen,
              () => this.actions.folder(),
              'Ctrl + Shift + O',
              '',
              '',
              16,
            ),
          ]
        : []),
      others,
    )
    const frag = document.createDocumentFragment()
    if (!root)
      frag.append(
        btn(
          tr('打开文件夹'),
          FolderInput,
          () => this.actions.folder(),
          '',
          tr('打开文件夹'),
          'open-folder',
        ),
      )
    else if (!this.rootCollapsed) {
      try {
        await this.branch(root, frag, 0)
      } catch (e) {
        frag.append(el('p', 'empty', tr('无法访问此文件夹')))
        report(e)
      }
    }
    if (serial !== this.pending) return
    this.files.classList.toggle('collapsed', this.rootCollapsed)
    this.files.replaceChildren(head, this.scroll)
    this.scroll.replaceChildren(frag)
    this.selectFile()
  }
  private rootMenu(root: string): Items {
    return [
      !!root && {
        glyph: Search,
        name: tr('文件夹全文搜索'),
        keys: 'Ctrl Shift F',
        fn: this.actions.search,
      },
      { glyph: RefreshCw, name: tr('刷新文件'), fn: () => this.refresh() },
      !browser &&
        !!root && {
          glyph: FolderOpen,
          name: mac ? tr('在访达中显示') : tr('打开所在文件夹'),
          fn: () => call('reveal', { path: root }),
        },
      { glyph: FileClock, name: tr('最近打开'), fn: () => this.recent(), keys: 'Ctrl R' },
      !browser &&
        !!root && {
          glyph: PanelTopClose,
          name: tr('关闭文件夹'),
          fn: () => {
            this.session.settings.root = ''
            this.session.remember()
            return this.refresh()
          },
        },
      null,
      { glyph: PanelTopOpen, name: tr('打开示例文件夹'), fn: this.actions.goExamples },
    ]
  }
  private async branch(path: string, fragment: DocumentFragment, depth: number) {
    const entries = await this.children(path)
    if (!entries.length) {
      fragment.append(el('p', 'empty', tr('此处没有文稿')))
      return
    }
    const size = this.pageSizes.get(path) ?? 180
    for (const entry of entries.slice(0, size)) {
      const { path: target, isDir, name } = entry
      const open = this.expanded.has(target)
      const node = btn(name)
      node.removeAttribute('data-hint')
      node.title = target
      node.className = 'tree-node'
      node.style.setProperty('--level', String(depth))
      node.dataset.path = target
      if (isDir) {
        node.setAttribute('aria-expanded', String(open))
        node.append(icon(open ? ChevronDown : ChevronRight, 13), icon(open ? FolderOpen : Folder, 16))
      } else node.append(el('span', 'indent'), icon(name.endsWith('.txt') ? File : FileText, 16))
      node.append(el('span', 'filename', name))
      node.onclick = () =>
        run(async () => {
          if (isDir) {
            if (open) this.expanded.delete(target)
            else this.expanded.add(target)
            await this.render()
          } else await this.actions.open(target)
        })
      node.oncontextmenu = (e) => {
        e.preventDefault()
        menu({ x: e.clientX, y: e.clientY }, this.fileMenu(entry))
      }
      fragment.append(node)
      if (isDir && open && depth < 32) await this.branch(target, fragment, depth + 1)
    }
    if (size < entries.length) {
      const show = btn(
        tr('显示更多文件'),
        ChevronDown,
        () => {
          this.pageSizes.set(path, size + 180)
          return this.render()
        },
        '',
        tr('显示更多（还有 {n} 项）', { n: entries.length - size }),
        'open-folder',
      )
      fragment.append(show)
    }
  }
  fileMenu(entry: Entry): Items {
    const { isDir, path, name } = entry
    return [
      {
        name: isDir ? tr('设为工作区') : tr('打开文稿'),
        glyph: isDir ? FolderOpen : FileText,
        fn: () => (isDir ? this.actions.folder(path) : this.actions.open(path)),
      },
      !isDir && { name: tr('重命名'), glyph: PencilLine, fn: () => this.rename(path, name) },
      {
        name: tr('复制路径'),
        glyph: Copy,
        fn: async () => {
          await navigator.clipboard.writeText(path)
          notify(tr('已复制文件路径'))
        },
      },
      !browser && {
        name: mac ? tr('在访达中显示') : tr('打开所在文件夹'),
        glyph: FolderOpen,
        fn: () => call('reveal', { path }),
      },
      !isDir && browser?.remove(this.session, { path, name, isDir }),
    ]
  }
  async rename(path: string, name: string) {
    const value = await inputDialog(tr('重命名文稿'), name, tr('重命名'))
    if (!value || value === name) return
    const target = value.includes('.') ? value : value + name.slice(name.lastIndexOf('.'))
    if (this.session.find(path.slice(0, -name.length) + target)) throw Error(tr('目标文稿已打开'))
    await this.session.rename(path, target)
    notify(tr('已重命名为「{name}」', { name: target }))
  }
  selectFile() {
    const path = this.session.active?.path
    for (const row of this.scroll.querySelectorAll<HTMLButtonElement>('.tree-node')) {
      const active = equalPath(row.dataset.path, path)
      if (active !== row.classList.contains('selected')) row.classList.toggle('selected', active)
    }
  }
  private outlineHeader() {
    const title = el('div', 'section-title')
    const control = btn(
      tr('文档大纲'),
      this.collapsed ? ChevronRight : ChevronDown,
      () => {
        this.collapsed = !this.collapsed
        this.outlineHeader()
      },
      '',
      tr('文档大纲'),
      'root-name',
      14,
    )
    control.setAttribute('aria-expanded', String(!this.collapsed))
    title.append(
      control,
      spacer(),
      btn(tr('跳转到标题'), ListTree, () => this.jumpMenu(), 'Ctrl + Shift + G', '', '', 16),
    )
    this.outline.classList.toggle('collapsed', this.collapsed)
    this.outline.replaceChildren(title, this.outlineList)
  }
  renderOutline(headings: Heading[], truncated = false) {
    this.headings = headings
    this.outlineView.set(headings, truncated, this.session.active)
  }
  locate(pos: number) {
    this.outlineView.locate(pos, this.session.active)
  }
  jumpMenu() {
    if (!this.headings.length) {
      notify(tr('当前文稿没有标题'))
      return
    }
    palette(
      tr('跳转到标题'),
      this.headings.map((h) => ({
        name: h.label,
        keys: 'H' + h.level + ' · ' + tr('第 {n} 行', { n: h.line }),
        glyph: ListTree,
        fn: () => this.actions.jump(h.pos),
      })),
    )
  }
  private asAction(e: Entry): Action {
    return {
      name: e.name,
      glyph: e.isDir ? Folder : FileText,
      detail: e.path,
      fn: () => (e.isDir ? this.actions.folder(e.path) : this.actions.open(e.path)),
    }
  }
  async recent() {
    const entries = await call<Entry[]>('get_recent')
    palette(tr('最近打开'), [
      ...entries.map((e) => this.asAction(e)),
      {
        name: tr('清除最近打开记录'),
        glyph: Clock3,
        fn: async () => {
          await call('clear_recent')
          this.session.forgetClosed()
          notify(tr('已清除最近打开记录'))
        },
      },
    ])
  }
  async quick() {
    const all: Action[] = [],
      seen = new Set<string>()
    const add = (e: Entry) => {
      if (!seen.has(e.path)) {
        seen.add(e.path)
        all.push(this.asAction(e))
      }
    }
    for (const t of this.session.tabs) {
      if (t.path) add({ path: t.path, name: t.name, isDir: false })
      else all.push({ name: t.name, glyph: SquarePen, fn: () => this.session.activate(t) })
    }
    for (const entries of this.cache.values()) for (const e of entries) add(e)
    const refresh = palette(tr('搜索已打开、最近使用和侧栏中的文稿'), all)
    for (const e of await call<Entry[]>('get_recent')) add(e)
    refresh()
  }
}

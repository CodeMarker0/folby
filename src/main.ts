import { t as tr, getLocale, setLocale, systemLocale } from './i18n'
import { fixedButton, translateShell } from './ui'
import './app.css'
import './presentation.css'
import { productName, version } from '../src-tauri/tauri.conf.json'
import { mac, windows, isPreedit, shortcut, nativeKey, type NativeCommand } from './keyboard'
import { sectionEnd, moveSection } from './sections'
import { review } from './review'
import { searchFolder } from './search'
import {
  Star,
  ExternalLink,
  ArrowUpFromLine,
  FolderArchive,
  ClipboardCheck,
  PanelTop,
  ListFilter,
  Undo2,
  Plus,
  FolderOpen,
  FilePlus2,
  PanelLeft,
  X,
  Minus,
  Square,
  Copy,
  Ellipsis,
  ChevronDown,
  CodeXml,
  Focus,
  Printer,
  Search,
  Replace,
  Save,
  SaveAll,
  History,
  TextCursorInput,
  Command,
  BookOpen,
  Clock3,
  CircleCheck,
  CircleAlert,
  Circle,
  FileCode2,
  FileText,
  Settings,
  Maximize2,
  Minimize2,
  Target,
  Loader,
  Moon,
  ArrowDownToLine,
  ListTree,
  Rows3,
  Clipboard,
  Info,
  ScanLine,
} from 'lucide'
import { MarkdownEditor } from './editor'
import { bookmarkPosition } from './editor/bookmarks'
import { escapeCell, focusedTable } from './editor/table'
import { exportImage } from './media'
import { TabStrip } from './tabs'
import { EmptyWorkspace } from './empty-workspace'
import { Stats } from './stats'
import { IdleController } from './idle'
import { rememberPoint, resumePoint, releasePreviews } from './reading'
import { Session, dirty, type Tab } from './session'
import { Format } from './format'
import { browser, call, desktop, win } from './host'
import { progress } from './progress'
import { ImageTools } from './image-tools'
import './image-tools.css'
import { Sidebar } from './sidebar'
import { preferences } from './preferences'
import {
  configureUpdates,
  installAction,
  installUpdate,
  stopUpdates,
  updatePanel,
  watchUpdates,
} from './update-panel'
import { analyze, countWords } from './analysis'
import { fileName, joinPath, relativeDoc, stem, type Incoming } from './document'
import {
  $,
  btn,
  bindPop,
  el,
  label,
  icon,
  run,
  dismiss,
  notify,
  report,
  inputDialog,
  dialog,
  confirmChoice,
  keyPopup,
  palette,
  sep,
  spacer,
  popup,
  type Action,
  type Items,
} from './ui'

// The saved preference determines which additional pack to load.
const initial = systemLocale()
void setLocale(initial === 'zh-CN' || initial === 'ja' ? initial : 'en')
$('#brand strong').textContent = productName
let nativeMenu = false
const doc = document.documentElement
const media = matchMedia('(prefers-color-scheme: dark)')
let source = false,
  focused = false,
  fullScreen = false,
  ready = false
let stats = analyze('')
let deferredIncoming = false
let openingTimer = 0
let openingNotice: HTMLElement | undefined
const session = new Session({
  waiting: (path) => {
    // A requested tab can be on a slow drive. Keep tab navigation and
    // cancellation live, but never send input to the outgoing document.
    clearTimeout(openingTimer)
    openingNotice?.remove()
    openingNotice = undefined
    if (path) {
      dismiss()
      editor.finishComposition()
      editor.view.contentDOM.blur()
    }
    for (const area of ['#page', '#toolbar', '#warning', '#status', '.outline']) {
      const node = document.querySelector<HTMLElement>(area)
      if (node) node.inert = !!path
    }
    if (!path) {
      queueMicrotask(() => {
        if (
          ready &&
          session.active &&
          !session.closing &&
          !session.navigating &&
          document.activeElement === document.body
        )
          editor.focus()
      })
      return
    }
    openingTimer = window.setTimeout(() => {
      const notice = el('div', 'toast navigation-wait')
      notice.append(
        el('span', '', tr('正在打开文稿…') + ' ' + fileName(path)),
        btn(
          tr('取消'),
          undefined,
          () => session.cancelNavigation(),
          'Esc',
          tr('取消') + ' (Esc)',
          'secondary',
        ),
      )
      openingNotice = notice
      $('#notifications').append(notice)
    }, 180)
  },
  freeze: (value) => {
    $('#workspace').inert = value
    if (!value && deferredIncoming) {
      deferredIncoming = false
      run(() => incoming())
    }
  },
  beforeLeave: (t) => {
    editor.finishComposition()
    t.point = rememberPoint(editor.view)
  },
  switch: switchTab,
  state: updateStatus,
  tabs: updateTabs,
  files: () => run(refreshFiles),
  recentChanged: () => emptyWorkspace.refresh(),
  reload: (t) => {
    if (t === session.active) switchTab()
  },
})
const editor = new MarkdownEditor($('#page'), {
  placeholder: tr('开始写作，输入 / 插入内容'),
  onChange: (text, changes) => {
    if (!session.active) return
    session.edit(session.active, text)
    statsController.update(false, changes)
    format.update(true)
  },
  onCellFormat: () => format.update(),
  onSelection: (s) => {
    followReading = false
    side.locate(s.from)
    format.update()
    selectionStatus()
  },
  onLink: (href) => run(() => follow(href)),
  resolveImage: (src, signal) => imageTools.resolve(src, signal),
  onImageFile: (file) =>
    run(async () => {
      const tab = session.active
      if (!tab) return
      const insertion = captureInsertion(tab)
      if (file.size > 16 * 1024 * 1024) throw Error(tr('图片不能超过 16 MiB'))
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      await insertImage(tab, data, insertion)
    }),
})
const openImageSettings = () => preferences(session, apply, restoreEditorFocus, true)
const imageTools = new ImageTools(editor, session, openImageSettings)
const format = new Format(editor, async () => {
  if (session.active) await insertImage(session.active)
})
const emptyWorkspace = new EmptyWorkspace({
  create,
  open: (path) => (path ? session.open(path) : openFile()),
  folder: () => openFolder(),
  recent: () => side.recent(),
})
function refreshFiles() {
  emptyWorkspace.refresh()
  return side.refresh()
}
const side = new Sidebar(session, {
  open: async (p) => {
    await session.open(p)
  },
  folder: openFolder,
  create,
  settings: userSettings,
  leaveFocus: () => {
    focused = false
  },
  theme: toggleTheme,
  jump: (pos) => jumpTo(pos, 'start'),
  apply,
  history: versions,
  goExamples: () => examples(false),
  search: workspaceSearch,
  section: async (heading, operation) => {
    if (!session.active) return
    const text = session.active.text
    const current = statsController.fresh ? stats : analyze(text)
    if (current.truncated) {
      notify(tr('标题数量超过大纲上限，已停用整节修改'))
      return
    }
    const { headings } = current
    const index = headings.findIndex((h) => h.pos === heading.pos && h.label === heading.label)
    if (index < 0) {
      notify(tr('大纲已变化，请重新选择'))
      return
    }
    const to = headings[sectionEnd(headings, index)]?.pos ?? text.length
    if (operation === 'select') {
      editor.goTo(heading.pos, to)
      return
    }
    if (operation === 'copy') {
      await navigator.clipboard.writeText(text.slice(heading.pos, to))
      notify(tr('本节内容已复制'))
      return
    }
    const tx = moveSection(text, headings, index, operation)
    if (tx) {
      editor.view.dispatch(tx)
      editor.focus()
      statsController.update(true)
    }
  },
})

const modes = $('#modes'),
  metrics = $('#metrics'),
  state = $('#state')
const tabStrip = new TabStrip(session, {
  focus: () => editor.focus(),
  rename: (path, name) => side.rename(path, name),
  fileItems: (entry) => side.fileMenu(entry),
})
const statusBtn = fixedButton(
  '保存',
  CircleCheck,
  () => session.save(),
  'Ctrl + S',
  '',
  'save-state',
  14,
)
const countBtn = fixedButton('文稿统计', undefined, showStats, '', '', 'stat-text')
const position = el('span', 'position')
const focusBtn = fixedButton('专注模式', Focus, toggleFocus, 'F8', '', '', 16)
const sourceBtn = fixedButton('源码模式', CodeXml, toggleSource, 'Ctrl + /', '', '', 17)
const typewriterBtn = fixedButton('打字机模式', TextCursorInput, toggleTypewriter, 'F9', '', '', 16)
const modeLabel = fixedButton('文稿信息', undefined, showStats, '', 'Markdown', 'mode-label')
const goalBtn = fixedButton('设定写作目标', Target, goal, '', '', 'goal', 14)
const divider = sep()
state.append(statusBtn)
metrics.append(countBtn, goalBtn)
modes.append(position, modeLabel, divider, sourceBtn, typewriterBtn, focusBtn)
const statsController = new Stats(
  () => session.active,
  (value) => {
    stats = value
    side.renderOutline(stats.headings, stats.truncated)
    selectionStatus()
  },
  report,
)

function displayMode() {
  const name = source ? tr('Markdown 源码') : 'Markdown'
  if (modeLabel.textContent !== name) modeLabel.textContent = name
}
function selectionStatus() {
  displayMode()
  const state = editor.view.state
  const { from, to, head } = state.selection.main
  const line = state.doc.lineAt(head)
  const location = tr('行 {row}，列 {col}', { row: line.number, col: head - line.from + 1 })
  if (position.textContent !== location) position.textContent = location
  const selected =
    from === to
      ? ''
      : to - from < 30000
        ? tr('选中 {n} 字  /  ', { n: countWords(state.sliceDoc(from, to)) })
        : tr('选中 {n} 字符  /  ', { n: to - from })
  const summary =
    selected +
    tr('{count} 字  ·  {minutes} 分钟', {
      count: stats.words.toLocaleString(getLocale()),
      minutes: stats.minutes,
    })
  if (countBtn.textContent !== summary) countBtn.textContent = summary
  const goal = session.settings.goal
  goalBtn.hidden = !goal
  if (goal) {
    const progress = Math.min(100, Math.floor((stats.words / goal) * 100))
    if (goalBtn.textContent !== progress + '%')
      goalBtn.replaceChildren(icon(Target, 14), el('span', '', progress + '%'))
    label(goalBtn, tr('{count} / {goal} 字 · 修改写作目标', { count: stats.words, goal }))
  }
}
async function goal() {
  const value = await inputDialog(
    tr('写作目标（字）'),
    String(session.settings.goal || 1000),
    tr('设定'),
    tr('输入 0 关闭目标'),
  )
  if (value === null) return
  if (!/^\d{1,8}$/.test(value)) throw Error(tr('请输入 0 到 99999999 之间的整数'))
  session.settings.goal = Number(value)
  session.remember()
  selectionStatus()
}
function showStats() {
  const t = session.active
  if (!t) return
  const panel = el('div', 'stats')
  panel.append(el('h3', '', t.name))
  for (const [name, value] of [
    [tr('字数'), stats.words],
    [tr('字符（不含空白）'), stats.characters],
    [tr('段落'), stats.paragraphs],
    [tr('行数'), editor.view.state.doc.lines],
    [tr('预计阅读'), tr('{n} 分钟', { n: stats.minutes })],
    [tr('任务完成'), stats.done + ' / ' + stats.total],
    [tr('文件编码'), 'UTF-8' + (t.bom ? ' BOM' : '')],
    [tr('换行符'), t.eol],
  ]) {
    const row = el('div', 'number-row')
    row.append(el('span', '', String(name)), spacer(), el('strong', '', String(value)))
    panel.append(row)
  }
  panel.append(
    btn(
      tr('设定写作目标'),
      Target,
      () => {
        dismiss()
        return goal()
      },
      '',
      tr('设定写作目标'),
      'secondary',
    ),
  )
  popup(countBtn, panel)
}

function switchTab(last?: Tab) {
  dismiss()
  if (last && session.tabs.includes(last)) {
    last.snap = editor.snapshot()
    releasePreviews(session.tabs.filter((tab) => tab !== session.active))
  }
  const t = session.active
  imageTools.reset()
  editor.view.contentDOM.blur()
  doc.classList.toggle('no-document', !t)
  if (!t) {
    if (focused) {
      focused = false
      apply()
    }
    statsController.dispose()
    stats = analyze('')
    editor.setText('')
    imageTools.release()
    side.renderOutline([])
    updateTabs()
    updateStatus()
    emptyWorkspace.show()
    return
  }
  emptyWorkspace.hide()
  if (t.snap) {
    editor.restore(t.snap)
    t.snap = undefined
  } else {
    editor.setText(t.text)
    if (t.point) resumePoint(editor.view, t.point)
  }
  imageTools.release()
  updateTabs()
  updateStatus()
  statsController.update(true)
  if (!t.path || ready) editor.focus()
  if (ready && t.path) run(() => session.check(t, true))
}

let readingFrame = 0,
  followReading = false
const scrollElement = editor.view.scrollDOM
// Cursor motion and manual reading are distinct. A caret scroll emitted
// by the editor must not move the outline four sections above the caret.
for (const name of ['wheel', 'touchstart'])
  scrollElement.addEventListener(
    name,
    () => {
      followReading = true
    },
    { passive: true },
  )
scrollElement.addEventListener(
  'pointerdown',
  (e) => {
    if (e.target === scrollElement || e.button === 1) followReading = true
  },
  { passive: true },
)
editor.view.scrollDOM.addEventListener(
  'scroll',
  () => {
    if (readingFrame || !ready || !session.settings.sidebar || !followReading) return
    readingFrame = requestAnimationFrame(() => {
      readingFrame = 0
      if (!followReading) return
      const view = editor.view
      const { scrollTop, scrollHeight, clientHeight } = view.scrollDOM
      const block = view.lineBlockAtHeight(scrollTop + Math.min(100, clientHeight * 0.25))
      side.locate(
        scrollTop < 5
          ? 0
          : scrollTop + clientHeight >= scrollHeight - 2
            ? view.state.doc.length
            : block.from,
      )
    })
  },
  { passive: true },
)
function jumpTo(pos: number, align: 'center' | 'start' = 'center') {
  followReading = false
  editor.goTo(pos, pos, align)
  side.locate(pos)
}
function create() {
  session.create()
  editor.focus()
}
function updateTabs() {
  statsController.retain(session.tabs)
  const t = session.active
  const title = t ? (dirty(t) ? '● ' : '') + t.name + ' — ' + productName : productName
  document.title = title
  if (win) run(() => win!.setTitle(title))
  tabStrip.update()
  side.selectFile()
}
function cycle(n: number) {
  const a = session.tabs
  if (!a.length) return
  const i = session.active ? a.indexOf(session.active) : n > 0 ? -1 : 0
  session.activate(a[(i + n + a.length) % a.length])
}
function moveTab(offset: number) {
  const t = session.active
  if (t) session.reorder(t, session.tabs.indexOf(t) + offset)
}
function updateStatus() {
  const t = session.active
  if (!t) {
    $('#warning').hidden = true
    $('#warning').replaceChildren()
    return
  }
  const text = t.saving
    ? tr('正在保存')
    : t.external
      ? tr('磁盘文件已变更')
      : dirty(t)
        ? tr('未保存')
        : t.unverified
          ? tr('尚未确认原文件状态')
          : t.path
            ? tr('已保存')
            : tr('新文稿')
  const glyph = t.saving
    ? Loader
    : t.external || t.unverified
      ? CircleAlert
      : dirty(t)
        ? Circle
        : CircleCheck
  statusBtn.replaceChildren(icon(glyph, dirty(t) && !t.external ? 10 : 14), el('span', '', text))
  statusBtn.classList.toggle('changed', dirty(t) || !!t.external || !!t.unverified)
  statusBtn.title = t.path || t.name
  const warning = $('#warning')
  warning.hidden = !t.external && !t.recovered && !t.fromHistory
  if (warning.hidden) return
  const message =
    t.external === 'missing'
      ? tr('找不到原文件，当前内容仍在编辑器中。')
      : t.external
        ? tr('文件已被其他程序修改。')
        : t.fromHistory
          ? tr('正在编辑历史版本，手动保存前不会自动写回。')
          : tr('已从本机恢复未保存的草稿。')
  warning.replaceChildren(icon(CircleAlert, 16), el('span', '', message), spacer())
  if (t.external !== 'missing' && t.path)
    warning.append(btn(tr('载入磁盘版本'), undefined, () => session.reload(), '', tr('载入磁盘版本')))
  const saveAs = !!t.external || !t.path
  warning.append(
    btn(
      saveAs ? tr('另存为') : tr('保存草稿'),
      undefined,
      () => session.save(t, saveAs),
      '',
      saveAs ? tr('另存为') : tr('保存草稿'),
    ),
  )
}

function restoreEditorFocus() {
  // A native dialog can restore focus before the browser restores the caret.
  if (editor.view.hasFocus) editor.view.focus()
}
function userSettings() {
  preferences(session, apply, restoreEditorFocus)
}
let appliedLocale = ''
function apply() {
  const s = session.settings
  configureUpdates(s.autoUpdate)
  imageTools.configure(!browser && s.autoLoadImages)
  if (appliedLocale !== getLocale()) {
    appliedLocale = getLocale()
    session.translateUntitled()
    translateShell()
    browser?.translate()
    $('#dropzone strong').textContent = tr('松开以打开文稿、文件夹或插入图片')
    side.translate()
    format.update()
    if (session.active) {
      updateTabs()
      updateStatus()
      selectionStatus()
    } else if (ready) {
      updateTabs()
      emptyWorkspace.show()
    }
    if (win && mac) run(() => call('set_native_locale'))
  }
  const theme = s.theme === 'system' ? (media.matches ? 'dark' : 'light') : s.theme
  doc.dataset.theme = theme
  doc.dataset.accent = s.accent
  doc.style.setProperty('--tracking', s.letterSpace + 'em')
  doc.style.setProperty('--focus-visibility', String(s.focusFade / 100))
  doc.dataset.font = s.font
  doc.classList.toggle('no-side', !s.sidebar || focused)
  doc.classList.toggle('no-tools', !s.toolbar || focused)
  doc.classList.toggle('focused', focused)
  doc.classList.toggle('native-frame', !!browser || !windows)
  doc.style.setProperty('--side', s.sideWidth + 'px')
  doc.style.setProperty('--font-size', s.fontSize + 'px')
  doc.style.setProperty('--line-height', String(s.lineHeight))
  doc.style.setProperty('--paper-width', s.width + 'px')
  side.updateTheme(theme === 'dark')
  editor.configure({
    placeholder: tr('开始写作，输入 / 插入内容'),
    source,
    typewriter: s.typewriter,
    focusMode: focused,
    spellcheck: s.spellcheck,
  })
  for (const [b, value] of [
    [sourceBtn, source],
    [typewriterBtn, s.typewriter],
    [focusBtn, focused],
  ] as const) {
    b.setAttribute('aria-pressed', String(value))
    b.classList.toggle('active', value)
  }
  displayMode()
  session.remember()
}
window.addEventListener('languagechange', () => {
  if (ready && session.settings.language === 'system')
    run(async () => {
      if (await setLocale('system')) apply()
    })
})

function toggleSource() {
  source = !source
  apply()
  editor.focus()
}
function toggleTheme() {
  session.settings.theme = doc.dataset.theme === 'dark' ? 'light' : 'dark'
  apply()
}
function toggleTypewriter() {
  session.settings.typewriter = !session.settings.typewriter
  apply()
  editor.focus()
}
function toggleFocus() {
  focused = !focused
  apply()
  editor.focus()
  if (focused) notify(tr('已进入专注模式，按 Esc 退出'))
}
function toggleToolbar() {
  session.settings.toolbar = !session.settings.toolbar
  apply()
}
async function toggleFull() {
  if (!win) return
  await win.setFullscreen(!fullScreen)
  fullScreen = !fullScreen
  doc.classList.toggle('fullscreen', fullScreen)
}
media.onchange = () => {
  if (session.settings.theme === 'system') apply()
}

async function openFolder(path?: string, startup = false) {
  if (!path) {
    const paths = await call<string[]>('pick', { folder: true })
    if (!paths[0]) return
    path = paths[0]
  }
  await side.setRoot(path, startup)
  session.settings.sidebar = true
  if (focused) focused = false
  apply()
}
async function openFile() {
  const paths = await call<string[]>('pick', { folder: false })
  await openGroup(paths)
  if (browser && paths.length) await side.refresh()
}
async function openGroup(paths: string[], startup = false) {
  if (!paths.length) return
  if (paths.length === 1) {
    await session.open(paths[0], true, startup)
    return
  }
  session.defer(paths)
  for (let i = paths.length - 1; i >= 0; i--) {
    try {
      await session.open(paths[i], true, startup)
      return
    } catch (e) {
      if (startup && session.skipped) break
      report(e)
    }
  }
}
async function examples(openGuide: boolean, startup = false) {
  const request = call<string>('starter_folder')
  const root = await (startup ? session.startupRead(request) : request)
  if (!openGuide) await side.setRoot(root, startup)
  if (startup && session.skipped) return
  const name = browser?.example(openGuide) ?? (openGuide ? tr('写作指南.md') : tr('湖上清晨.md'))
  await session.open(joinPath(root, name), true, startup)
}
let linkRequest = 0
async function follow(href: string) {
  const request = ++linkRequest
  const [path, hash] = href.split('#')
  if (/^https?:\/\//i.test(href)) {
    const url = new URL(href)
    const choice = await confirmChoice(tr('在浏览器中打开？'), url.href, [tr('打开链接'), tr('取消')])
    if (choice === 0) await call('browse', { href: url.href })
    return
  }
  if (path) {
    const base = session.active?.path
    const target = base ? relativeDoc(base, path) : undefined
    if (!target) throw Error(tr('仅支持网页、文内锚点与相对路径文稿'))
    if ((await session.open(target)) !== session.active) return
  }
  if (hash && session.active) {
    let anchor: string
    try {
      anchor = decodeURIComponent(hash).normalize('NFC').toLowerCase()
    } catch {
      notify(tr('未找到这个标题'))
      return
    }
    const state = editor.view.state
    const position = await bookmarkPosition(state, session.active.text, anchor)
    if (request !== linkRequest || state.doc !== editor.view.state.doc) return
    if (position !== undefined) return jumpTo(position, 'start')
    const headings = statsController.fresh ? stats.headings : analyze(session.active.text).headings
    const item = headings.find((h) => {
      const value = h.label
        .replace(/<\/?u>/g, '')
        .normalize('NFC')
        .toLowerCase()
      return value.replace(/\s+/g, '-') === anchor || value === anchor
    })
    if (item) jumpTo(item.pos, 'start')
    else notify(tr('未找到这个标题'))
  }
}
const idleController = new IdleController({
  active: () => document.hasFocus(),
  hidden: () => document.hidden,
  target: async (idle) => {
    if (windows && win) await call('webview_idle', { idle })
  },
  release: () => {
    imageTools.release()
    statsController.release()
    releasePreviews(session.tabs, 0)
  },
})
for (const event of ['focus', 'blur']) window.addEventListener(event, () => idleController.refresh())
document.addEventListener('visibilitychange', () => idleController.refresh())
function captureInsertion(tab: Tab) {
  const { view } = editor
  const selection = view.state.selection
  const revision = tab.revision
  const cell = focusedTable(view)?.captureInsertion()
  return {
    cell,
    valid: () =>
      tab === session.active &&
      !session.closing &&
      !editor.composing &&
      !view.state.readOnly &&
      revision === tab.revision &&
      view.state.selection.eq(selection) &&
      (cell ? cell.valid() : !focusedTable(view)),
  }
}
async function insertImage(t: Tab, dataUrl?: string, { valid, cell } = captureInsertion(t)) {
  if (t !== session.active || session.closing) {
    notify(tr('文稿已切换，请重新插入图片'))
    return
  }
  if (!t.path) {
    if (
      (await confirmChoice(
        tr('先保存文稿'),
        tr('本地图片将复制到文稿旁的 assets 文件夹，文中只保留相对路径。'),
        [tr('保存文稿'), tr('取消')],
      )) !== 0 ||
      !(await session.save(t))
    )
      return
  }
  dataUrl ??= await call<string>('pick_image')
  if (!dataUrl) return
  if (!valid()) {
    notify(tr('选区已变化，请重新插入图片'))
    return
  }
  const path = t.path
  const src = await call<string>('save_image', { path, dataUrl })
  if (!valid() || path !== t.path) {
    notify(tr('图片已保存为 {src}', { src }))
    return
  }
  const selected = cell?.text ?? editor.selection.text
  const label =
    selected
      .slice(0, 120)
      .replace(/[\[\]\\\r\n]/g, '')
      .replace(/[\ud800-\udfff]/gu, '') || tr('图片')
  const image = '![' + label + '](' + src + ')'
  if (cell) return cell.insert(image)
  const { doc, selection } = editor.view.state
  const { from, to } = selection.main
  if (editor.inTableRow()) return editor.insert(escapeCell(image))
  const prefix = doc.lineAt(from).from === from ? '' : '\n\n'
  const suffix = doc.lineAt(to).to === to ? '\n' : '\n\n'
  editor.insertImage(prefix, image, suffix)
}

let publishing = false
async function publish(mode: 'html' | 'print' | 'pdf' = 'html') {
  if (!session.active) return
  if (publishing) {
    notify(tr('已有导出任务进行中'))
    return
  }
  publishing = true
  editor.finishComposition()
  const t = session.active
  const { font, theme, toc } = session.settings
  const path = t.path,
    text = t.text
  const nativePdf = mode === 'pdf' && desktop && windows
  const task = progress(
    mode !== 'html' && !nativePdf ? tr('正在准备打印…') : tr('正在导出…'),
    t.name,
    true,
  )
  const options = {
    signal: task.signal,
    onProgress: task.onProgress,
    lang: getLocale(),
    font,
    theme,
    toc,
    validateDataImage:
      desktop || browser
        ? (dataUrl: string) => call<boolean>('validate_image_data', { dataUrl })
        : undefined,
    resolveImage: (src: string) => exportImage(path, src),
  }
  try {
    const module = await import('./publish')
    if (mode !== 'html') {
      const result = await module.printMarkdown(text, {
        ...options,
        sourceName: t.name,
        exportPdf: nativePdf
          ? async (name) => {
              task.close()
              if (task.signal.aborted) return null
              return call<string | null>('export_pdf', { name })
            }
          : undefined,
      })
      if (result.path)
        notify(
          [tr('已导出 {name}', { name: fileName(result.path) }), ...result.warnings].join(' · '),
          !!result.warnings.length,
        )
      else if (result.path === undefined && result.warnings.length)
        notify(result.warnings.join(' · '), true)
    } else {
      const { html, warnings } = await module.exportHtml(text, options)
      task.close()
      if (task.signal.aborted) return
      const output = await call<string | null>('publish_html', {
        name: stem(t.name) + '.html',
        dir: path || session.settings.root || null,
        html,
      })
      if (output)
        notify(
          warnings.length
            ? tr('网页已导出。') + warnings.join(' · ')
            : tr('已导出 {name}', { name: fileName(output) }),
          !!warnings.length,
        )
    }
  } catch (e) {
    if (task.signal.aborted || (e instanceof DOMException && e.name === 'AbortError'))
      notify(tr('已取消导出'))
    else throw e
  } finally {
    task.close()
    publishing = false
  }
}
async function versions() {
  const tab = session.active
  if (!tab) return
  const { history } = await import('./revisions')
  if (tab === session.active && !session.closing && !document.querySelector('dialog[open]'))
    await history(session, editor, updateStatus)
}
async function preflight(files = false) {
  const tab = session.active
  if (!tab) return
  const { inspectDocument } = await import('./preflight')
  if (tab === session.active && !session.closing && !document.querySelector('dialog[open]'))
    await inspectDocument(session, editor, files)
}
function exportItems(): Items {
  if (!session.active) return []
  return [
    browser?.markdown(session.active),
    { name: tr('发稿检查'), glyph: ClipboardCheck, keys: 'Ctrl Shift J', fn: () => preflight() },
    { name: tr('导出 Markdown 和图片'), glyph: FolderArchive, fn: () => preflight(true) },
    null,
    { name: tr('导出 HTML'), glyph: FileCode2, fn: () => publish() },
    ...(desktop && windows
      ? [{ name: tr('导出 PDF'), glyph: FileText, keys: 'Ctrl Alt P', fn: () => publish('pdf') }]
      : []),
    {
      name: desktop && windows ? tr('系统打印') : tr('打印 / 导出 PDF'),
      glyph: Printer,
      keys: 'Ctrl P',
      fn: () => publish('print'),
    },
    null,
    {
      name: tr('另存为 Markdown'),
      glyph: SaveAll,
      keys: 'Ctrl Shift S',
      fn: () => session.save(session.active, true),
    },
  ]
}
function fileItems(): Items {
  const tab = session.active
  return [
    { name: tr('新建文稿'), glyph: FilePlus2, keys: 'Ctrl N', fn: create },
    { name: tr('打开文稿'), glyph: FolderOpen, keys: 'Ctrl O', fn: openFile },
    !browser && {
      name: tr('打开文件夹'),
      glyph: PanelLeft,
      keys: 'Ctrl Shift O',
      fn: () => openFolder(),
    },
    { name: tr('最近打开'), glyph: Clock3, keys: 'Ctrl R', fn: () => side.recent() },
    null,
    tab && { name: tr('保存'), glyph: Save, keys: 'Ctrl S', fn: () => session.save() },
    tab && {
      name: tr('另存为'),
      glyph: SaveAll,
      keys: 'Ctrl Shift S',
      fn: () => session.save(tab, true),
    },
    tab && { name: tr('版本历史'), glyph: History, fn: versions },
    tab ? null : false,
    tab && { name: tr('中文排版检查'), glyph: ScanLine, keys: 'Ctrl Shift L', fn: () => review(editor) },
    { name: tr('文件夹全文搜索'), glyph: Search, keys: 'Ctrl Shift F', fn: workspaceSearch },
    tab && {
      name: tr('查找与替换'),
      glyph: Replace,
      keys: 'Ctrl H',
      fn: () => editor.command('replace'),
    },
    { name: tr('命令面板'), glyph: Command, keys: 'Ctrl Shift P', fn: commandPalette },
    tab && {
      name: session.settings.toolbar ? tr('隐藏格式工具栏') : tr('显示格式工具栏'),
      glyph: PanelTop,
      fn: toggleToolbar,
    },
    !browser && {
      name: fullScreen ? tr('退出全屏') : tr('进入全屏'),
      glyph: fullScreen ? Minimize2 : Maximize2,
      keys: 'F11',
      fn: toggleFull,
    },
    null,
    {
      name: tr('偏好设置'),
      glyph: Settings,
      keys: 'Ctrl ,',
      fn: userSettings,
    },
    { name: tr('写作指南'), glyph: BookOpen, keys: 'F1', fn: () => examples(true) },
    installAction(),
    { name: tr('关于 Folby'), glyph: Info, fn: about },
  ]
}
function workspaceSearch() {
  searchFolder(
    session,
    (from, to) => editor.goTo(from, to, 'search'),
    editor.selection.text.slice(0, 256).split('\n')[0],
  )
}
function commandPalette() {
  const tab = session.active
  const extras: Items = [
    ...(!browser ? [{ name: tr('图片与图床设置'), glyph: Settings, fn: openImageSettings }] : []),
    session.tabs.length > 0 && { name: tr('切换标签页'), glyph: ListFilter, fn: () => tabStrip.list() },
    {
      name: tr('重新打开关闭的文稿'),
      glyph: Undo2,
      keys: 'Ctrl Shift T',
      fn: () => session.reopen(),
      disabled: !session.canReopen,
    },
    { name: tr('快速打开'), glyph: Search, keys: 'Ctrl Q', fn: () => side.quick() },
    { name: tr('显示或隐藏侧边栏'), glyph: PanelLeft, keys: 'Ctrl \\', fn: () => side.toggle() },
    { name: tr('切换深色主题'), glyph: Moon, fn: toggleTheme },
    { name: tr('打开示例文件夹'), glyph: BookOpen, fn: () => examples(false) },
  ]
  if (tab)
    extras.push(
      { name: tr('图片操作'), glyph: ScanLine, fn: () => imageTools.list() },
      { name: tr('跳转到标题'), glyph: ListTree, keys: 'Ctrl Shift G', fn: () => side.jumpMenu() },
      { name: tr('切换源码模式'), glyph: CodeXml, keys: 'Ctrl /', fn: toggleSource, checked: source },
      { name: tr('切换专注模式'), glyph: Focus, keys: 'F8', fn: toggleFocus, checked: focused },
      {
        name: tr('切换打字机模式'),
        glyph: TextCursorInput,
        keys: 'F9',
        fn: toggleTypewriter,
        checked: session.settings.typewriter,
      },
      { name: tr('设定写作目标'), glyph: Target, fn: goal },
      { name: tr('跳转到行'), glyph: Rows3, keys: 'Ctrl G', fn: goLine },
      {
        name: tr('复制全文 Markdown'),
        glyph: Clipboard,
        fn: async () => {
          await navigator.clipboard.writeText(tab.text)
          notify(tr('已复制 Markdown'))
        },
      },
      ...format.all(),
    )
  const actions = [...fileItems(), ...exportItems(), ...extras].filter((a): a is Action => !!a)
  palette(tr('输入命令或查找快捷键'), actions, true)
}
async function goLine() {
  const value = await inputDialog(tr('跳转到行'), String(editor.selection.line), tr('跳转'))
  if (value === null) return
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > editor.view.state.doc.lines) throw Error(tr('无效的行号'))
  jumpTo(editor.view.state.doc.line(n).from)
}
function about() {
  const { root, content, show } = dialog(tr('关于 Folby'), 'about')
  const logo = el('img')
  logo.src = '/folby.svg'
  logo.alt = ''
  logo.width = 62
  const repository = el('a', 'project-link')
  repository.href = 'https://github.com/CodeMarker0/folby'
  repository.title = repository.href
  repository.append(icon(Star, 16), el('span', '', tr('在 GitHub 上点个 Star')), icon(ExternalLink, 13))
  repository.onclick = (event) => {
    event.preventDefault()
    run(() => call('browse', { href: repository.href }))
  }
  content.append(
    logo,
    el('h2', '', productName),
    el('p', '', version + tr('   ·   本地 Markdown 编辑器')),
    el('small', '', tr('文稿和历史保存在本机。')),
    repository,
    ...(!browser ? [updatePanel(root)] : []),
  )
  show()
}
const exportBtn = bindPop('导出', ArrowUpFromLine, exportItems, '', '导出', 'export')
exportBtn.append(icon(ChevronDown, 12))
const more = bindPop('更多操作', Ellipsis, fileItems, '', '', 'app-menu')
$('#actions').append(exportBtn, more)
$('#new').append(fixedButton('新建文稿', Plus, create, 'Ctrl + N'))
const zoom = fixedButton('最大化', Square, () => win?.toggleMaximize(), '', '', '', 12)
$('#window').append(
  fixedButton('最小化', Minus, () => win?.minimize(), '', '', '', 15),
  zoom,
  fixedButton('关闭窗口', X, () => win?.close(), 'Alt + F4', '', 'win-close', 16),
)
function zoomFont(step: number) {
  session.settings.fontSize = Math.min(28, Math.max(13, session.settings.fontSize + step))
  apply()
}
let zoomDistance = 0,
  lastZoom = 0
editor.view.scrollDOM.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey || e.metaKey || editor.composing || !session.settings.wheelZoom) return
    e.preventDefault()
    if (e.timeStamp - lastZoom > 300) zoomDistance = 0
    lastZoom = e.timeStamp
    zoomDistance += e.deltaY * (e.deltaMode === 0 ? 1 : 32)
    if (Math.abs(zoomDistance) < 72) return
    const direction = -Math.sign(zoomDistance)
    zoomDistance = 0
    zoomFont(direction)
  },
  { passive: false },
)

const nativeActions: Record<NativeCommand, () => unknown> = {
  new: create,
  open: openFile,
  'open-folder': () => openFolder(),
  save: () => session.save(),
  'save-as': () => session.save(session.active, true),
  'close-tab': () => session.close(),
  print: () => publish('print'),
  preferences: userSettings,
  about,
}
const shortcuts = new Map<string, () => unknown>([
  ...Object.entries(nativeKey).map(([key, id]) => [key, nativeActions[id]] as const),
  ['c-r', () => side.recent()],
  ['c-s-t', () => session.reopen()],
  ['c-pageup', () => cycle(-1)],
  ['c-pagedown', () => cycle(1)],
  ['c-s-pageup', () => moveTab(-1)],
  ['c-s-pagedown', () => moveTab(1)],
  ['c-tab', () => cycle(1)],
  ['c-s-tab', () => cycle(-1)],
  ['c-q', () => side.quick()],
  ['c-s-p', commandPalette],
  ['c-\\', () => side.toggle()],
  ['c-s-f', workspaceSearch],
  ['c-=', () => zoomFont(1)],
  ['c-s-+', () => zoomFont(1)],
  ['c-+', () => zoomFont(1)],
  ['c--', () => zoomFont(-1)],
  ['f1', () => examples(true)],
  ['f11', toggleFull],
  ['f5', refreshFiles],
])
const documentShortcuts = new Map<string, () => unknown>([
  ['c-a-p', () => publish('pdf')],
  ['c-/', toggleSource],
  ['c-e', toggleSource],
  ['c-s-l', () => review(editor)],
  ['c-s-j', () => preflight()],
  ['c-g', goLine],
  ['c-s-g', () => side.jumpMenu()],
  ['f8', toggleFocus],
  ['f9', toggleTypewriter],
])

const editorFallback = new Map<string, 'undo' | 'redo' | 'find' | 'replace'>([
  ['c-z', 'undo'],
  ['c-s-z', 'redo'],
  ['c-y', 'redo'],
  ['c-f', 'find'],
  ['c-h', 'replace'],
])

function shortcutAction(combo: string, target: EventTarget | null) {
  if (combo === 'escape' && !$('.qy-find, .qy-language-inline')) {
    if (focused) return toggleFocus
    if (fullScreen) return toggleFull
  }
  // A closed menu can leave focus outside the editor. Keep undo local to text fields.
  const command = editorFallback.get(combo)
  if (!command) return shortcuts.get(combo) ?? (session.active && documentShortcuts.get(combo))
  if (!session.active) return
  const element = target instanceof Element ? target : null
  if (editor.view.hasFocus || editor.view.dom.contains(element)) return
  if (
    (command === 'undo' || command === 'redo') &&
    element?.closest('input,textarea,select,[contenteditable=true]')
  )
    return
  return () => {
    editor.focus()
    editor.command(command)
  }
}

function keys(e: KeyboardEvent) {
  if (!ready && e.key === 'Escape' && !document.querySelector('dialog[open]')) {
    session.skipStartup()
    e.preventDefault()
    return
  }
  if (
    session.closing ||
    !ready ||
    isPreedit(e) ||
    editor.composing ||
    document.querySelector('dialog[open]')
  )
    return
  if (keyPopup(e)) return
  const combo = shortcut(e)
  if (session.navigating) {
    if (combo === 'escape' || combo === 'c-w') {
      e.preventDefault()
      e.stopImmediatePropagation()
      session.cancelNavigation()
      return
    }
    if (!['c-n', 'c-o', 'c-s-o', 'c-tab', 'c-s-tab', 'c-pageup', 'c-pagedown'].includes(combo)) {
      if (e.ctrlKey || e.metaKey) e.preventDefault()
      return
    }
  }
  if (nativeMenu && e.metaKey && Object.hasOwn(nativeKey, combo)) return
  if (mac && e.metaKey && !e.altKey && e.code === 'KeyH') {
    e.stopPropagation()
    return
  }
  if (session.active && mac && combo === 'c-h') {
    e.preventDefault()
    e.stopImmediatePropagation()
    dismiss()
    editor.command('replace')
    return
  }
  const fn = shortcutAction(combo, e.target)
  if (!fn) return
  e.preventDefault()
  e.stopImmediatePropagation()
  if (e.repeat && (fn === toggleSource || combo === 'c-p' || combo === 'c-a-p' || combo === 'c-q'))
    return
  dismiss()
  run(fn)
}
if (browser) {
  for (const key of ['c-s-o', 'f11', 'f5', 'c-r', 'c-w', 'c-s-t']) shortcuts.delete(key)
  documentShortcuts.delete('c-a-p')
  browser.attach(session, openFile, refreshFiles)
}
window.addEventListener('keydown', keys, true)
document.addEventListener('contextmenu', (e) => {
  if (!(e.target as Element).closest('.cm-content,input,textarea,pre,[contenteditable=true]'))
    e.preventDefault()
})
window.addEventListener('focus', () => {
  if (ready) run(() => session.check())
})
window.addEventListener('blur', () => {
  if (ready) {
    if (!session.closing && !editor.composing) {
      if (session.active) session.active.point = rememberPoint(editor.view)
      run(() => session.remember(true))
    }
    run(() => session.flushDrafts())
  }
})
window.setInterval(() => {
  if (ready && document.hasFocus() && !editor.composing && !session.closing)
    run(() => session.check(session.active, true))
}, 8500)

async function incoming(startup = false) {
  if (session.closing) {
    deferredIncoming = true
    return false
  }
  const fetch = call<Incoming[]>('launch_files')
  const inputs = await (startup ? session.startupRead(fetch) : fetch)
  if (inputs.length > 1 && inputs.every((f) => !f.error && !f.image && !f.isDir)) {
    await openGroup(
      inputs.map((f) => f.path),
      startup,
    )
    return true
  }
  let imageTarget: Tab | undefined
  for (const f of inputs) {
    if (startup && session.skipped) break
    try {
      if (f.error) throw Error(f.error)
      if (f.isDir) await openFolder(f.path, startup)
      else if (f.image) {
        imageTarget ??= session.active ?? session.create()
        const insertion = captureInsertion(imageTarget)
        const read = call<string>('take_image', { token: f.image })
        const data = await (startup ? session.startupRead(read) : read)
        await insertImage(imageTarget, data, insertion)
      } else await session.open(f.path, true, startup)
    } catch (e) {
      if (startup && session.skipped) break
      report(e)
    }
  }
  return !!inputs.length
}
async function quitEditor(installVersion?: string) {
  if (!ready) {
    session.skipStartup()
    return
  }
  if (session.closing || document.querySelector('dialog[open]')) return
  try {
    if (installVersion) {
      if (!(await installUpdate(installVersion, () => session.quit()))) return
    } else {
      if (!(await session.quit())) return
      stopUpdates()
    }
    if (win) await win.destroy()
    else session.resume()
  } catch (err) {
    session.resume()
    report(err)
  }
}
async function updateMaximizeButton() {
  if (!win || !windows) return
  const max = await win.isMaximized()
  zoom.replaceChildren(icon(max ? Copy : Square, 12))
  label(zoom, max ? tr('还原') : tr('最大化'))
}

async function start() {
  if (win) {
    await win.onCloseRequested(async (e) => {
      e.preventDefault()
      await quitEditor()
    })
    win
      .listen<boolean>('drop-hover', (ev) => {
        $('#dropzone').hidden = !ev.payload
      })
      .catch(report)
    win.onResized(updateMaximizeButton).catch(report)
    if (mac) {
      await win.listen<NativeCommand>('native-command', ({ payload }) => {
        if (!ready || session.closing || document.querySelector('dialog[open]')) return
        if (session.navigating && !['new', 'open', 'open-folder'].includes(payload)) {
          if (payload === 'close-tab') session.cancelNavigation()
          return
        }
        if (!Object.hasOwn(nativeActions, payload)) return
        editor.finishComposition()
        dismiss()
        run(nativeActions[payload])
      })
      nativeMenu = true
    }
  }
  $('#dropzone').append(
    icon(ArrowDownToLine, 35),
    el('strong', '', tr('松开以打开文稿、文件夹或插入图片')),
  )
  await session.load()
  apply()
  watchUpdates(more, quitEditor)
  try {
    if (localStorage.getItem('folby.update.failed')) {
      localStorage.removeItem('folby.update.failed')
      notify(tr('更新未完成，将保留当前版本。'), true)
    }
  } catch {}
  const { settings: s } = session
  const restored = session.tabs[0]
  if (restored) session.activate(restored)
  let received = false
  try {
    if (!session.skipped) received = await incoming(true)
    if (!received && !s.initialized && !session.tabs.length && !session.skipped) {
      await examples(false, true)
    } else if (s.root) {
      await side.setRoot(s.root, true)
    } else await side.render()
  } catch (error) {
    if (!session.skipped) report(error)
    await side.showDeferredRoot()
  }
  // A file supplied by the shell takes focus, while the previous session
  // remains available as lazy tabs. Skipping never erases that session.
  if (s.restore) await session.restorePrevious()
  if (!session.active) {
    if (s.restore && s.emptyWorkspace && !session.skipped) switchTab()
    else create()
  }
  updateTabs()
  updateStatus()
  session.initialized = true
  ready = true
  session.remember()
  if (win) {
    await win.listen('incoming', () => run(() => incoming()))
    run(() => incoming())
  }
}
const loading = el('div', 'loading')
const logo = el('img')
logo.src = '/folby.svg'
logo.width = 38
loading.append(
  logo,
  el('span', '', tr('正在打开文稿…')),
  btn(tr('跳过恢复'), undefined, () => session.skipStartup(), '', tr('跳过恢复'), 'secondary'),
)
const slow = window.setTimeout(() => {
  if (!ready) {
    document.body.append(loading)
    if (win) run(() => win!.show())
  }
}, 650)
start()
  .catch((e) => {
    report(e)
    if (!session.active) create()
    ready = true
  })
  .finally(() => {
    clearTimeout(slow)
    loading.remove()
    // The OS can focus the native window without focusing a contenteditable
    // inside it. Accept the first keystroke while leaving dialogs alone.
    const primeEditor = () => {
      if (
        session.active &&
        document.activeElement === document.body &&
        !document.querySelector('dialog[open]') &&
        !session.navigating
      )
        editor.focus()
    }
    primeEditor()
    doc.dataset.ready = 'true'
    performance.mark('folby-ready')
    if (win)
      run(async () => {
        await win!.show()
        await win!.setFocus()
        primeEditor()
        await updateMaximizeButton()
      })
  })

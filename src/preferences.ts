import { t as tr, locales, localeNames, setLocale } from './i18n'
import { productName, version } from '../src-tauri/tauri.conf.json'
import { hint, windows } from './keyboard'
import {
  Check,
  Trash2,
  RefreshCw,
  History,
  Minus,
  Plus,
  Palette,
  Type,
  PenLine,
  HardDrive,
  Keyboard,
  Images,
  type IconNode,
} from 'lucide'
import { btn, confirmChoice, dialog, el, icon, notify, report, spacer } from './ui'
import { browser, call } from './host'
import type { Session } from './session'
import { defaults, type Settings } from './document'

import { storeBuild, updatePanel } from './update-panel'
import { imagePreferences } from './image-preferences'
export function preferences(
  session: Session,
  apply: () => void,
  restoreFocus: () => void,
  images = false,
) {
  const s = session.settings
  const { root, content: body, show, close } = dialog(tr('偏好设置'), 'preferences', restoreFocus)
  const nav = el('nav', 'prefs-nav')
  nav.setAttribute('role', 'tablist')
  nav.setAttribute('aria-label', tr('设置分类'))
  nav.setAttribute('aria-orientation', 'vertical')
  const sections = el('div', 'prefs-pages')
  body.append(nav, sections)
  const pages: { tab: HTMLButtonElement; panel: HTMLElement }[] = []
  function select(index: number, focus = false) {
    for (const [i, { tab, panel }] of pages.entries()) {
      panel.hidden = i !== index
      tab.classList.toggle('active', i === index)
      tab.tabIndex = i === index ? 0 : -1
      tab.setAttribute('aria-selected', String(i === index))
    }
    if (focus) pages[index].tab.focus()
  }
  function page(name: string, glyph: IconNode) {
    const i = pages.length
    const tab = btn(name, glyph, () => select(i), '', name)
    tab.id = 'prefs-' + i
    tab.removeAttribute('data-hint')
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', 'prefs-content-' + i)
    const panel = el('section', 'prefs-page')
    panel.id = 'prefs-content-' + i
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', tab.id)
    panel.tabIndex = 0
    pages.push({ tab, panel })
    tab.onkeydown = (e) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      select(
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? pages.length - 1
            : (i + pages.length + (e.key === 'ArrowDown' ? 1 : -1)) % pages.length,
        true,
      )
    }
    nav.append(tab)
    sections.append(panel)
    return panel
  }
  let content = page(tr('外观'), Palette)
  const add = (name: string, control: HTMLElement, hint = '') => {
    const row = el('div', 'setting-row')
    const info = el('div')
    info.append(el('strong', '', name))
    if (hint) info.append(el('small', '', hint))
    row.append(info, spacer(), control)
    content.append(row)
    return row
  }
  const choice = <K extends keyof Settings>(key: K, name: string, options: [Settings[K], string][]) => {
    const select = el('select', 'field')
    select.setAttribute('aria-label', name)
    for (const [value, label] of options)
      select.add(new Option(label, String(value), false, s[key] === value))
    select.onchange = async () => {
      const value = options[select.selectedIndex][0]
      if (key !== 'language') {
        s[key] = value
        apply()
        return
      }
      const language = value as Settings['language']
      const previous = s.language
      try {
        if (!(await setLocale(language))) {
          select.value = String(s.language)
          return
        }
      } catch (error) {
        select.value = previous
        report(error)
        return
      }
      s.language = language
      apply()
      if (root.open) {
        close()
        preferences(session, apply, restoreFocus)
      }
    }
    add(name, select)
  }
  const toggle = (
    key:
      | 'autosave'
      | 'autoUpdate'
      | 'autoLoadImages'
      | 'spellcheck'
      | 'restore'
      | 'typewriter'
      | 'toolbar'
      | 'toc'
      | 'rememberPosition'
      | 'wheelZoom',
    name: string,
    hint = '',
  ) => {
    const control = el('input', 'switch')
    control.type = 'checkbox'
    control.checked = s[key]
    control.setAttribute('aria-label', name)
    control.onchange = () => {
      s[key] = control.checked
      apply()
    }
    const row = add(name, control, hint)
    row.classList.add('clickable')
    row.onclick = (e) => {
      if (e.target !== control) control.click()
    }
    return row
  }
  choice('language', tr('界面语言'), [
    ['system', tr('跟随系统')],
    ...locales.map((l) => [l, localeNames[l]] as [typeof l, string]),
  ])
  content.append(el('h3', '', tr('主题')))
  const themes = el('div', 'swatches')
  for (const [key, name] of [
    ['light', tr('明亮')],
    ['paper', tr('暖纸')],
    ['dark', tr('深色')],
    ['system', tr('跟随系统')],
  ] as const) {
    const b = el('button', 'theme-choice ' + key)
    b.type = 'button'
    b.setAttribute('aria-pressed', String(s.theme === key))
    const preview = el('span', 'mini')
    preview.append(el('i'), el('i'), el('i'), icon(Check, 14))
    b.append(preview, el('span', '', name))
    b.onclick = () => {
      s.theme = key
      for (const option of themes.children) option.setAttribute('aria-pressed', String(option === b))
      apply()
    }
    themes.append(b)
  }
  content.append(themes)
  const accents = el('div', 'pref-accents')
  for (const [key, name, color] of [
    ['red', tr('朱红'), '#cf5138'],
    ['green', tr('松青'), '#28765e'],
    ['blue', tr('海蓝'), '#3565b4'],
    ['purple', tr('藤紫'), '#8057ad'],
    ['ochre', tr('赭黄'), '#ad6a22'],
  ] as const) {
    const b = btn(name)
    b.style.setProperty('--sample', color)
    b.append(icon(Check, 15))
    b.setAttribute('aria-pressed', String(s.accent === key))
    b.onclick = () => {
      s.accent = key
      for (const c of accents.children) c.setAttribute('aria-pressed', String(c === b))
      apply()
    }
    accents.append(b)
  }
  add(tr('强调色'), accents)
  toggle('toolbar', tr('显示格式工具栏'))
  choice('focusFade', tr('专注模式下的背景文字'), [
    [35, '35%'],
    [50, '50%'],
    [65, '65%'],
    [80, '80%'],
  ])
  content = page(tr('排版'), Type)
  const sample = el('div', 'type-preview')
  sample.append(
    el('strong', '', tr('在湖上写作')),
    el('span', '', tr('一叶轻舟驶进晨雾。The lake at dawn.')),
  )
  content.append(sample)
  choice('font', tr('正文字体'), [
    ['sans', tr('系统黑体')],
    ['serif', tr('宋体')],
    ['kai', tr('楷体')],
    ['mono', tr('等宽字体')],
  ])
  const step = el('div', 'step')
  const size = el('span', '', String(s.fontSize))
  const adjust = (n: number) => {
    s.fontSize = Math.min(28, Math.max(13, s.fontSize + n))
    size.textContent = String(s.fontSize)
    apply()
  }
  step.append(
    btn(tr('减小字号'), Minus, () => adjust(-1)),
    size,
    btn(tr('增大字号'), Plus, () => adjust(1)),
  )
  add(tr('字号'), step)
  choice('width', tr('正文宽度'), [
    [580, tr('紧凑 · 580')],
    [720, tr('标准 · 720')],
    [880, tr('宽松 · 880')],
    [1080, tr('超宽 · 1080')],
  ])
  choice('lineHeight', tr('行间距'), [
    [1.55, tr('1.55 倍')],
    [1.7, tr('1.7 倍')],
    [1.85, tr('1.85 倍')],
    [2.1, tr('2.1 倍')],
  ])
  choice('letterSpace', tr('字间距'), [
    [0, tr('标准')],
    [0.025, tr('微宽')],
    [0.05, tr('舒展')],
    [0.08, tr('宽松')],
  ])
  const reset = btn(
    tr('恢复默认排版'),
    RefreshCw,
    () => {
      s.font = defaults.font
      s.width = defaults.width
      s.lineHeight = defaults.lineHeight
      s.letterSpace = defaults.letterSpace
      s.fontSize = defaults.fontSize
      size.textContent = String(s.fontSize)
      const values = [s.font, s.width, s.lineHeight, s.letterSpace]
      sample
        .parentElement!.querySelectorAll('select')
        .forEach((control, i) => (control.value = String(values[i])))
      apply()
    },
    '',
    tr('恢复默认排版'),
    'reset-type',
    14,
  )
  content.append(reset)
  content = page(tr('编辑'), PenLine)
  toggle('wheelZoom', tr('按住 Ctrl 滚动调整字号'))
  toggle('typewriter', tr('打字机模式'), tr('输入时保持当前行居中'))
  toggle('spellcheck', tr('系统拼写检查'))
  toggle('toc', tr('导出 HTML 时添加目录'))
  content.append(el('h3', '', tr('会话')))

  toggle('restore', tr('启动时恢复标签页'))
  toggle('rememberPosition', tr('记住阅读位置'))
  content = page(tr('存储'), HardDrive)
  toggle('autosave', tr('自动保存'), tr('停笔 2 秒后保存已有文件'))
  content.append(el('div', 'privacy-note', tr('草稿和每篇最多 40 个历史版本保存在本机，未经加密。')))
  if (!browser) {
    content.append(el('h3', '', tr('软件更新')))
    if (!storeBuild) toggle('autoUpdate', tr('自动更新')).classList.add('update-switch')
    content.append(updatePanel(root))
  }
  content.append(el('h3', '', tr('本地数据')))
  add(
    tr('清除最近打开记录'),
    btn(
      tr('清除记录'),
      History,
      async () => {
        await call('clear_recent')
        session.forgetClosed()
        notify(tr('已清除最近打开记录'))
      },
      '',
      tr('清除'),
      'secondary',
    ),
  )
  add(
    tr('清除全部版本历史'),
    btn(
      tr('清空历史'),
      Trash2,
      async () => {
        if (
          (await confirmChoice(
            tr('清空所有版本？'),
            tr('此操作无法撤销。已保存的文稿和恢复草稿将保留。'),
            [tr('清空历史'), tr('取消')],
            0,
          )) !== 0
        )
          return
        await call('clear_history')
        notify(tr('已清空历史'))
      },
      '',
      tr('清除'),
      'secondary',
    ),
  )
  const imageIndex = pages.length
  if (!browser) {
    content = page(tr('图片'), Images)
    toggle('autoLoadImages', tr('自动加载网络图片'), tr('仅限公网 HTTPS。图片来源可看到你的 IP 地址。'))
    const imagePanel = el('div', 'image-preferences')
    imagePreferences(imagePanel, s, apply)
    content.append(imagePanel)
  }
  content = page(tr('快捷键'), Keyboard)
  for (const [group, keys] of [
    [
      tr('文稿'),
      [
        [tr('新建'), 'Ctrl N'],
        ...(!browser ? [[tr('打开文件夹'), 'Ctrl Shift O'] as const] : []),
        [tr('快速打开'), 'Ctrl Q'],
        [tr('保存'), 'Ctrl S'],
        [tr('另存为'), 'Ctrl Shift S'],
        [tr('重新打开关闭的文稿'), 'Ctrl Shift T'],
        [tr('切换标签页'), 'Ctrl Tab'],
        [tr('文件夹全文搜索'), 'Ctrl Shift F'],
        [tr('发稿检查'), 'Ctrl Shift J'],
        [tr('系统打印'), 'Ctrl P'],
        ...(windows && !browser ? [[tr('导出 PDF'), 'Ctrl Alt P'] as const] : []),
      ],
    ],
    [
      tr('写作'),
      [
        [tr('显示命令面板'), 'Ctrl Shift P'],
        [tr('切换源码'), 'Ctrl /'],
        [tr('查找与替换'), 'Ctrl H'],
        [tr('中文排版检查'), 'Ctrl Shift L'],
        [tr('跳转到行'), 'Ctrl G'],
        [tr('跳转到标题'), 'Ctrl Shift G'],
        [tr('专注模式'), 'F8'],
        [tr('打字机模式'), 'F9'],
        [tr('全屏'), 'F11'],
      ],
    ],
    [
      tr('格式'),
      [
        [tr('加粗'), 'Ctrl B'],
        [tr('斜体'), 'Ctrl I'],
        [tr('链接'), 'Ctrl K'],
        [tr('一级至六级标题'), 'Ctrl 1–6'],
        [tr('有序列表'), 'Ctrl Shift 7'],
        [tr('无序列表'), 'Ctrl Shift 8'],
        [tr('任务列表'), 'Ctrl Shift 9'],
      ],
    ],
  ] as const) {
    content.append(el('h3', '', group))
    for (const [what, key] of keys) {
      const row = el('div', 'prefs-key')
      row.append(el('span', '', what), el('kbd', '', hint(key)))
      content.append(row)
    }
  }
  nav.append(spacer(), el('small', 'version', productName + ' · ' + version))
  select(images ? imageIndex : 0)
  show()
}

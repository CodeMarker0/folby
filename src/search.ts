import { t as tr } from './i18n'
import { isPreedit } from './keyboard'
import { CaseSensitive, FileText, Search } from 'lucide'
import { call } from './host'
import { dialog, el, icon, btn, notify, run } from './ui'
import { fileName } from './document'
import type { Session } from './session'

interface Hit {
  path: string
  name: string
  line: number
  from: number
  to: number
  excerpt: string
}
interface Scan {
  matches: Hit[]
  scanned: number
  truncated: boolean
}

export function searchFolder(
  session: Session,
  select: (from: number, to: number) => void,
  initial = '',
) {
  const path = session.settings.root
  if (!path) {
    notify(tr('请先打开一个文件夹'))
    return
  }
  const { root, content, close, show } = dialog('', 'palette folder-search')
  root.setAttribute('aria-label', tr('文件夹全文搜索'))
  const input = el('input')
  const summary = el('div', 'summary')
  const header = el('header')
  let sensitive = false,
    request = 0,
    index = -1,
    timer = 0
  const toggle = btn(tr('区分大小写'), CaseSensitive, () => {
    sensitive = !sensitive
    toggle.classList.toggle('active', sensitive)
    toggle.setAttribute('aria-pressed', String(sensitive))
    input.focus()
    schedule()
  })
  input.autofocus = true
  input.value = initial
  input.maxLength = 256
  input.placeholder = tr('搜索「{folder}」中的文稿内容', { folder: fileName(path) })
  input.setAttribute('aria-label', tr('全文搜索'))
  header.append(icon(Search, 19), input, toggle, el('kbd', '', 'Esc'))
  const list = el('div', 'results')
  content.append(header, summary, list)
  const point = (i: number, scroll = true) => {
    if (!list.childElementCount) return
    if (index >= 0) list.children[index]?.classList.remove('pointed')
    index = (i + list.childElementCount) % list.childElementCount
    list.children[index].classList.add('pointed')
    if (scroll) list.children[index].scrollIntoView({ block: 'nearest' })
  }
  const search = async (query: string, seq: number) => {
    const fold = (s: string) => (sensitive ? s : s.toLocaleLowerCase())
    let results: Scan
    try {
      results = await call<Scan>('search_folder', { path, query, caseSensitive: sensitive })
    } catch (e) {
      if (seq === request) summary.textContent = String(e)
      return
    }
    if (seq !== request || !root.open) return
    const fragment = document.createDocumentFragment()
    const key = fold(query)
    for (const [i, hit] of results.matches.entries()) {
      const row = el('button', 'option')
      row.title = hit.path
      const text = el(
        'span',
        'option-text',
        hit.path.slice(path.length + 1) + '  ·  ' + tr('第 {n} 行', { n: hit.line }),
      )
      const excerpt = el('small')
      const match = fold(hit.excerpt).indexOf(key)
      if (match !== -1) {
        excerpt.append(
          hit.excerpt.slice(0, match),
          el('mark', '', hit.excerpt.slice(match, match + query.length)),
          hit.excerpt.slice(match + query.length),
        )
      } else excerpt.textContent = hit.excerpt
      text.append(excerpt)
      row.append(icon(FileText), text)
      row.onclick = () =>
        run(async () => {
          close()
          const tab = await session.open(hit.path)
          if (fold(tab.text.slice(hit.from, hit.to)) === key) select(hit.from, hit.to)
          else {
            const offset = fold(tab.text).indexOf(key)
            if (offset >= 0) select(offset, offset + query.length)
            else notify(tr('文稿内容已有变化，在当前版本中找不到此文本'))
          }
        })
      row.onmousemove = () => point(i, false)
      fragment.append(row)
    }
    list.replaceChildren(fragment)
    point(0)
    summary.textContent =
      tr('已扫描 {files} 个磁盘文件，找到 {matches} 处匹配', {
        files: results.scanned,
        matches: results.matches.length,
      }) + (results.truncated ? tr('。已达上限或部分文件不可用') : '')
  }
  function schedule() {
    const seq = ++request
    clearTimeout(timer)
    index = -1
    list.replaceChildren()
    const query = input.value.trim()
    summary.textContent = query
      ? tr('正在搜索…')
      : tr('搜索已保存的内容。隐藏目录、离线文件和超过 8 MiB 的文稿将跳过。')
    if (query) timer = window.setTimeout(() => run(() => search(query, seq)), 180)
  }
  root.addEventListener('close', () => {
    request++
    clearTimeout(timer)
  })
  input.oninput = (e) => {
    if (!(e as InputEvent).isComposing) schedule()
  }
  input.addEventListener('compositionend', schedule)
  input.onkeydown = (e) => {
    if (isPreedit(e)) return
    if (e.key === 'ArrowDown') point(index + 1)
    else if (e.key === 'ArrowUp') point(index - 1)
    else if (e.key === 'Enter' && index >= 0) (list.children[index] as HTMLButtonElement).click()
    else return
    e.preventDefault()
  }
  show()
  input.select()
  schedule()
}

import { FileClock, FileText, History, RotateCcw, GitCompare, CheckCheck } from 'lucide'
import { isolateHistory } from '@codemirror/commands'
import { getLocale, t } from '../i18n'
import { call } from '../host'
import { btn, dialog, el, icon, notify, run, spacer } from '../ui'
import type { Session } from '../session'
import type { MarkdownEditor } from '../editor'
import { emphasize, replacements, type Change, type Difference } from './diff'
import './history.css'

interface Snapshot {
  id: string
  modified: number
  size: number
}
// Terminating the worker releases both documents when a new snapshot is
// selected. No previous response can populate a different history entry.
function compare(current: string, saved: string, signal: AbortSignal) {
  return new Promise<Difference>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const worker = new Worker(new URL('./diff.worker.ts', import.meta.url), {
      type: 'module',
      name: 'compare-snapshots',
    })
    const stop = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    const abort = () => {
      stop()
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const fail = () => {
      stop()
      reject(Error('DIFF_FAILED'))
    }
    const timeout = setTimeout(fail, 15000)
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = worker.onmessageerror = fail
    worker.onmessage = ({ data }) => {
      if (!data) fail()
      else {
        stop()
        resolve(data)
      }
    }
    worker.postMessage({ current, saved })
  })
}

function excerpt(source: string, from: number, to: number) {
  const sample = source.slice(from, Math.min(from + 3600, to))
  return sample.slice(0, 2400) + (sample.length > 2400 ? ' …' : '')
}
function snippet(title: string, kind: string, source: string, other: string) {
  const row = el('div', 'revision-line ' + kind)
  const words = el('div', 'revision-text')
  if (!source) words.append(el('em', '', t('此处为空')))
  else {
    const [prefix, mid, suffix] = emphasize(source, other)
    const visible = (s: string) => s.replace(/\n$/, '↵\n')
    const format = (s: string) =>
      s.endsWith('\n') && source.endsWith('\n') && other.replace(/\n$/, '') === source.slice(0, -1)
        ? visible(s)
        : s
    if (prefix) words.append(prefix)
    if (mid) words.append(el('mark', '', format(mid)))
    if (suffix) words.append(suffix)
    if (source === other) words.append(el('em', '', t('差异在预览范围外')))
  }
  row.append(el('small', '', title), words)
  return row
}

export async function history(session: Session, editor: MarkdownEditor, update: () => void) {
  editor.finishComposition()
  if (!session.active) return
  const tab = session.active
  const { path, text: current, revision } = tab
  if (!path) {
    notify(t('请先保存文稿'))
    return
  }
  const entries = await call<Snapshot[]>('list_history', { path })
  const unchanged = () =>
    session.active === tab && tab.path === path && tab.revision === revision && !session.closing
  if (!unchanged() || document.querySelector('dialog[open]')) return
  const { root, content, close, show } = dialog(t('版本历史 · ') + tab.name, 'history')
  if (!entries.length) {
    content.append(el('p', 'empty', t('暂无历史版本。下次保存更改前，Folby 会保留一份旧版本。')))
    show()
    return
  }
  const left = el('nav', 'timeline')
  left.setAttribute('aria-label', t('已保存的版本'))
  const right = el('section', 'snapshot')
  const toolbar = el('div', 'revision-toolbar')
  const preview = el('div', 'revision-body')
  preview.tabIndex = 0
  const status = el('span', 'revision-status')
  status.setAttribute('role', 'status')
  const foot = el('div', 'buttons')
  let comparison = true
  let saved = ''
  let work: AbortController | undefined
  let difference: Difference | undefined
  let compareFailed = false
  let loaded = false
  let selected = new Set<Change>()
  const changes = btn(
    t('对比当前稿'),
    GitCompare,
    () => display(true),
    '',
    t('对比当前稿'),
    'revision-switch',
    15,
  )
  const source = btn(
    t('查看原文'),
    FileText,
    () => display(false),
    '',
    t('查看原文'),
    'revision-switch',
    15,
  )
  const restoreAll = btn(
    t('恢复这个版本'),
    RotateCcw,
    () => restore(false),
    '',
    t('恢复这个版本'),
    'secondary',
    14,
  )
  const restoreParts = btn(
    t('恢复所选'),
    CheckCheck,
    () => restore(true),
    '',
    t('恢复所选'),
    'primary',
    15,
  )
  const copy = btn(
    t('在新标签打开'),
    FileClock,
    () => {
      if (!loaded || session.closing) return
      close()
      session.create(saved)
    },
    '',
    t('在新标签打开'),
    'secondary',
    14,
  )
  function restore(partial: boolean) {
    if (!loaded || tab.busy || tab.saving) {
      notify(t('请等待当前操作完成'))
      return
    }
    if (!unchanged() || editor.composing) {
      notify(t('文稿已更改，请重新打开版本历史'), true)
      return
    }
    if (saved === current) {
      notify(t('当前内容与此版本相同'))
      return
    }
    const chosen = partial ? difference?.changes.filter((c) => selected.has(c)) : undefined
    if (partial && !chosen?.length) return
    const patches = chosen
      ? replacements(current, saved, chosen)
      : [{ from: 0, to: current.length, insert: saved }]
    clearTimeout(tab.autoTimer)
    tab.fromHistory = true
    close()
    // A single isolated transaction keeps even a multi-part recovery undoable.
    editor.view.dispatch({
      changes: patches,
      selection: { anchor: patches[0].from },
      scrollIntoView: true,
      annotations: isolateHistory.of('full'),
      userEvent: 'input.restore',
    })
    editor.focus()
    update()
    notify(t('已载入历史内容，可撤销。保存后才会写入原文件'))
  }
  function updateActions() {
    copy.disabled = !loaded
    restoreAll.disabled = !loaded || saved === current
    restoreParts.hidden = !comparison || !difference?.changes.length
    restoreParts.disabled = !selected.size || !loaded
    const caption = t('恢复所选') + (selected.size ? ' · ' + selected.size : '')
    restoreParts.querySelector('span')!.textContent = caption
  }
  function display(showDiff: boolean) {
    comparison = showDiff
    changes.setAttribute('aria-pressed', String(showDiff))
    source.setAttribute('aria-pressed', String(!showDiff))
    preview.replaceChildren()
    preview.scrollTop = 0
    updateActions()
    if (!loaded) {
      preview.append(el('p', 'empty', t('正在读取…')))
      return
    }
    if (!showDiff) {
      preview.append(
        el(
          'pre',
          '',
          saved.slice(0, 80000) + (saved.length > 80000 ? t('\n… 仅预览前 8 万个字符') : ''),
        ),
      )
      return
    }
    if (!difference) {
      preview.append(
        el(
          'p',
          'empty',
          compareFailed ? t('无法完成对比，仍可查看原文或在新标签打开') : t('正在对比两个版本…'),
        ),
      )
      return
    }
    if (!difference.changes.length) {
      const empty = el('div', 'revision-empty')
      empty.append(icon(History, 26), el('p', '', t('当前内容与此版本相同')))
      preview.append(empty)
      return
    }
    if (difference.grouped)
      preview.append(el('p', 'revision-limit', t('差异较多，部分改动已合并显示，请在恢复前查看原文。')))
    let visible = 0
    const all = difference.changes
    const append = () => {
      const batch = all.slice(visible, visible + 30)
      for (const change of batch) {
        const item = el('article', 'revision-card')
        const head = el('label', 'revision-part')
        const box = el('input')
        box.type = 'checkbox'
        box.checked = selected.has(change)
        const updateSelected = () => {
          item.classList.toggle('selected', box.checked)
          if (box.checked) selected.add(change)
          else selected.delete(change)
          updateActions()
        }
        box.onchange = updateSelected
        item.classList.toggle('selected', box.checked)
        const caption = t('第 {n} 行', { n: change.line })
        const size = t('{before} → {after} 字符', {
          before: change.to - change.from,
          after: change.savedTo - change.savedFrom,
        })
        head.append(box, el('strong', '', caption), spacer(), el('span', '', size))
        box.setAttribute('aria-label', t('选择第 {n} 行的差异', { n: change.line }))
        const now = excerpt(current, change.from, change.to)
        const old = excerpt(saved, change.savedFrom, change.savedTo)
        item.append(head, snippet(t('当前稿'), 'now', now, old), snippet(t('历史稿'), 'past', old, now))
        preview.append(item)
      }
      visible += batch.length
      if (visible < all.length) {
        const more = btn(
          t('显示更多结果'),
          undefined,
          () => {
            more.remove()
            append()
          },
          '',
          t('显示更多结果'),
          'secondary',
        )
        preview.append(more)
      }
    }
    append()
  }
  toolbar.append(changes, source, spacer(), status)
  foot.append(copy, spacer(), restoreAll, restoreParts)
  right.append(toolbar, preview, foot)
  content.append(left, right)
  for (const entry of entries) {
    const date = new Date(entry.modified)
    const button = el('button')
    const dateLabel = date.toLocaleDateString(getLocale(), {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    const time = date.toLocaleTimeString(getLocale(), { hour12: false })
    button.append(
      el('strong', '', dateLabel),
      el('span', '', time + ' · ' + t('{size} 字节', { size: entry.size.toLocaleString(getLocale()) })),
    )
    button.onclick = () =>
      run(async () => {
        work?.abort()
        work = new AbortController()
        const { signal } = work
        for (const b of left.children) {
          b.classList.toggle('active', b === button)
          b.setAttribute('aria-pressed', String(b === button))
        }
        loaded = false
        selected.clear()
        saved = ''
        difference = undefined
        compareFailed = false
        status.textContent = ''
        display(comparison)
        let value: string
        try {
          value = await call<string>('read_history', { path, id: entry.id })
        } catch (e) {
          if (signal.aborted) return
          preview.replaceChildren(el('p', 'empty', t('此版本暂时无法读取')))
          throw e
        }
        if (signal.aborted || !root.open) return
        saved = value
        loaded = true
        display(comparison)
        try {
          const result = await compare(current, saved, signal)
          if (signal.aborted) return
          difference = result
          status.textContent = t('{n} 处差异', { n: result.changes.length })
        } catch {
          if (signal.aborted) return
          compareFailed = true
        }
        if (comparison) display(true)
      })
    left.append(button)
  }
  root.addEventListener('close', () => work?.abort())
  show()
  ;(left.firstElementChild as HTMLButtonElement)?.click()
}

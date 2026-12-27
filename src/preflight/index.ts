import {
  Archive,
  CheckCheck,
  ChevronRight,
  FileImage,
  FileText,
  FolderArchive,
  Info,
  Link2,
  Loader,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  Workflow,
  Wrench,
} from 'lucide'
import type { MarkdownEditor } from '../editor'
import type { Session } from '../session'
import { draftId } from '../buffers'
import { fileName, stem } from '../document'
import { t, getLocale } from '../i18n'
import { call } from '../host'
import { btn, confirmChoice, dialog, el, icon, notify, report, run, spacer } from '../ui'
import { renderDiagram } from '../diagrams'
import { analyzeDraft, validate } from './check'
import { portableText, type CheckedAsset, type Problem, type Issue, type Link } from './scan'
import './preflight.css'

const messages: Record<Problem, string> = {
  empty: '链接地址为空或格式有误',
  unresolved: '引用未定义',
  unsupported: '暂不支持此路径或协议',
  missing: '本地文件缺失、无法读取或格式无效',
  alt: '图片缺少替代文字',
  offline: '网络图片离线时不可用',
  unclosed: '代码围栏未闭合',
  diagram: '图表无法渲染，导出时将保留源码',
  anchor: '找不到对应标题',
  section: '标题层级有跳跃',
  heading: '重复的标题可能导致跳转歧义',
  relative: '关联文稿不会随图片一起打包',
  oversize: '超出检查上限',
  outside: '图片位于文稿上级目录，请确认可分享',
  truncated: '检查未完成，请拆分文稿后重试',
}
export async function inspectDocument(session: Session, editor: MarkdownEditor, initialFiles = false) {
  editor.finishComposition()
  if (!session.active) return
  const tab = session.active
  const { text, path, revision } = tab
  const current = () =>
    session.active === tab && revision === tab.revision && path === tab.path && !session.closing
  const { root, content, close, show } = dialog(t('发稿检查'), 'preflight')
  const controller = new AbortController()
  const { signal } = controller
  const summary = el('section', 'audit-summary')
  const loading = el('p', 'audit-working', t('正在检查文稿…'))
  const progress = el('progress')
  loading.prepend(icon(Loader, 16))
  loading.setAttribute('role', 'status')
  summary.append(loading, progress)
  content.append(summary)
  show()
  let exporting = false
  let jobId = ''
  let pendingCancel = false
  function cancel() {
    if (!exporting || pendingCancel) return
    pendingCancel = true
    run(async () => {
      try {
        await call('cancel_bundle', { jobId })
      } finally {
        pendingCancel = false
      }
    })
  }
  root.addEventListener('close', () => {
    controller.abort()
    cancel()
  })
  try {
    const inventory = await analyzeDraft(text, signal)
    const result = await validate(
      inventory,
      {
        verify: async ({ kind, src }) =>
          path ? call<CheckedAsset>('check_asset', { path, kind, src }) : { ok: false },
        render: ({ source }) =>
          renderDiagram(source, {
            signal,
            theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
          }),
        progress: (done, total) => {
          progress.max = total
          progress.value = done
        },
      },
      signal,
    )
    if (signal.aborted || !root.open) return
    const { assets, issues, incomplete } = result
    const errors = issues.filter((i) => i.priority === 'error').length
    const warnings = issues.filter((i) => i.priority === 'notice').length
    const tips = issues.length - errors - warnings
    const subtitle = t('{errors} 个问题 · {warnings} 条提醒 · {tips} 个建议', { errors, warnings, tips })
    const status = el('div', 'audit-badge')
    status.classList.toggle('warn', !!(errors || warnings))
    status.append(icon(errors ? TriangleAlert : warnings ? Info : CheckCheck, 22))
    const title = el('div', 'audit-heading')
    title.append(
      el(
        'strong',
        '',
        incomplete
          ? t('检查未完成')
          : errors
            ? t('还有问题需要处理')
            : warnings
              ? t('分享前请留意')
              : t('未发现阻碍发布的问题'),
      ),
      el('small', '', subtitle),
    )
    title.setAttribute('aria-live', 'polite')
    const heading = el('div', 'audit-overview')
    heading.append(status, title)
    const counters = el('div', 'audit-counters')
    for (const [glyph, caption, count] of [
      [FileImage, t('图片'), inventory.images],
      [Link2, t('链接'), inventory.links],
      [Workflow, t('图表'), inventory.diagrams],
    ] as const) {
      const cell = el('span')
      cell.append(icon(glyph, 14), caption + ' ' + count)
      counters.append(cell)
    }
    heading.append(spacer(), counters)
    summary.replaceChildren(heading)
    const tabs = el('nav', 'audit-tabs')
    const list = el('section', 'audit-list')
    const note = el('p', 'audit-note')
    const foot = el('footer', 'audit-footer')
    const files = t('打包清单')
    const findings = t('检查结果')
    const issueTab = btn(findings, undefined, () => select(false), '', findings)
    const assetTab = btn(files, undefined, () => select(true), '', files)
    tabs.append(issueTab, assetTab)
    const refresh = btn(
      t('重新检查'),
      RefreshCw,
      () => {
        close()
        return inspectDocument(session, editor, showFiles)
      },
      '',
      t('重新检查'),
      'secondary',
      14,
    )
    const pack = btn(t('连图打包'), FolderArchive, () => select(true), '', t('连图打包'), 'primary', 16)
    const save = btn(t('保存 ZIP'), Archive, saveBundle, '', t('保存 ZIP'), 'primary', 16)
    const stop = btn(t('取消'), undefined, cancel, '', t('取消'), 'secondary')
    foot.append(refresh, spacer(), stop, pack, save)
    content.append(tabs, note, list, foot)
    let showFiles = false
    function active() {
      if (current()) return true
      notify(t('文稿已更改，请重新检查'), true)
      return false
    }
    async function replace(link: Link) {
      if (!active() || !path || exporting || tab.busy || tab.saving) return
      const dataUrl = await call<string | null>('pick_image')
      if (!dataUrl || !root.open || !active()) return
      const src = await call<string>('save_image', { path, dataUrl })
      if (!root.open || !current()) {
        notify(t('图片已保存为 {src}', { src }))
        return
      }
      close()
      editor.view.dispatch({
        changes: { from: link.urlFrom, to: link.urlTo, insert: src },
        userEvent: 'input.relink',
      })
      editor.focus()
      notify(t('已替换图片链接，可撤销'))
    }
    function finding(issue: Issue) {
      const row = el('div', 'audit-row ' + issue.priority)
      const item = el('button', 'audit-issue')
      const mark =
        issue.priority === 'error' ? TriangleAlert : issue.priority === 'notice' ? Info : Wrench
      const description = el('span', 'audit-description')
      description.append(el('strong', '', t(messages[issue.code])))
      if (issue.detail) description.append(el('small', '', issue.detail))
      item.append(
        icon(mark, 16),
        description,
        spacer(),
        el('small', 'line-ref', t('第 {n} 行', { n: issue.line })),
        icon(ChevronRight, 14),
      )
      item.onclick = () => {
        if (!active() || exporting) return
        close()
        editor.goTo(issue.from, Math.min(issue.to, issue.from + 4096))
      }
      row.append(item)
      const { link } = issue
      if (link?.kind === 'image' && issue.code === 'missing' && path) {
        row.append(btn(t('重新选择图片'), undefined, () => replace(link), '', t('替换'), 'audit-fix'))
      }
      return row
    }
    function select(files: boolean) {
      if (exporting) return
      showFiles = files
      list.replaceChildren()
      list.scrollTop = 0
      issueTab.setAttribute('aria-pressed', String(!files))
      assetTab.setAttribute('aria-pressed', String(files))
      pack.hidden = files
      save.hidden = !files
      stop.hidden = true
      save.disabled = incomplete || assets.length > 512
      pack.disabled = save.disabled
      if (files) {
        note.textContent = t(
          '将当前正文与 {n} 张可读取的本地图片装入 ZIP，只改副本中的图片路径。请确认下面的图片都可以分享。',
          { n: assets.length },
        )
        if (warnings || errors) note.textContent += ' ' + t('外部链接、其他文稿或缺失文件不会收集。')
        if (assets.length > 512) note.textContent = t('一次最多打包 512 张图片')
        const manifest = [['article.md', tab.name], ...assets.map((a) => ['assets/' + a.name, a.src])]
        for (const [i, [target, src]] of manifest.entries()) {
          const item = el('div', 'audit-file')
          item.append(
            icon(i ? FileImage : FileText, 16),
            el('span', '', src),
            spacer(),
            el('code', '', target),
          )
          list.append(item)
        }
      } else {
        note.textContent = t('仅检查本地引用、文章结构和图表，不联网验证外部地址。')
        if (!issues.length) {
          const empty = el('div', 'audit-clear')
          empty.append(
            icon(ShieldCheck, 30),
            el('strong', '', t('这份文稿已完成检查')),
            el('small', '', tab.name),
          )
          list.append(empty)
        } else {
          let shown = 0
          const append = () => {
            const page = issues.slice(shown, shown + 100)
            list.append(...page.map(finding))
            shown += page.length
            if (shown < issues.length) {
              const more = btn(
                t('显示更多结果'),
                undefined,
                () => {
                  more.remove()
                  append()
                },
                '',
                t('显示更多结果'),
                'audit-more',
              )
              list.append(more)
            }
          }
          append()
        }
      }
    }
    select(initialFiles)
    async function saveBundle() {
      if (!active() || exporting || incomplete) return
      if (
        (errors || warnings) &&
        (await confirmChoice(
          t('仍要打包？'),
          t('检查结果中有尚未解决的问题或提醒。未能收集的资源会保留原链接。'),
          [t('继续打包'), t('取消')],
        )) !== 0
      )
        return
      if (!root.open || !active()) return
      exporting = true
      refresh.disabled = assetTab.disabled = issueTab.disabled = save.disabled = true
      stop.hidden = false
      jobId = draftId()
      try {
        const article = portableText(text, inventory.refs, assets)
        const output = await call<string | null>('export_bundle', {
          request: {
            name: stem(tab.name) + '.zip',
            path,
            text: article,
            assets,
            jobId,
            locale: getLocale(),
          },
        })
        if (output) {
          close()
          notify(t('已打包 {name}', { name: fileName(output) }))
        }
      } finally {
        exporting = false
        stop.hidden = true
        refresh.disabled = assetTab.disabled = issueTab.disabled = save.disabled = false
      }
    }
  } catch (e) {
    if (!signal.aborted) {
      close()
      report(
        e instanceof Error && e.message === 'SCAN_FAILED'
          ? t('检查超时或无法解析文稿，请缩短后再试')
          : e,
      )
    }
  }
}

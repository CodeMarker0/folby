import { t as tr } from './i18n'
import { CheckCheck, ArrowRight, Crosshair } from 'lucide'
import type { MarkdownEditor } from './editor'
import { dialog, el, icon, btn, notify, spacer } from './ui'
import { proof } from './proof'
import { isolateHistory } from '@codemirror/commands'

export function review(editor: MarkdownEditor) {
  const original = editor.view.state.doc
  if (original.length > 2_000_000) {
    notify(tr('排版检查适用于 200 万字符以内的文稿'))
    return
  }
  const items = proof(original.toString())
  const { content, close, show } = dialog(tr('中文排版检查'), 'review')
  const summary = el(
    'p',
    '',
    items.length
      ? tr('检查中西文间距、空格和标点。跳过包含代码、链接和公式等标记的行。')
      : tr('没有发现需要调整的中西文间距、空格或标点。'),
  )
  content.append(summary)
  if (!items.length) {
    show()
    return
  }
  const master = el('input')
  master.type = 'checkbox'
  master.setAttribute('aria-label', tr('选择全部建议'))
  const select = el('label', 'select-all')
  const caption = el('span')
  select.append(master, caption)
  const list = el('div', 'suggestions')
  const apply = el('button', 'primary', tr('应用所选修改'))
  apply.prepend(icon(CheckCheck, 16))
  const update = () => {
    const checked = items.filter((item) => item.selected).length
    master.checked = checked === items.length
    master.indeterminate = checked > 0 && !master.checked
    apply.disabled = !checked
    caption.textContent =
      tr('已选 {chosen} / {total} 项', { chosen: checked, total: items.length }) +
      (items.length === 200 ? tr('（仅列出前 200 项）') : '')
  }
  const inputs: HTMLInputElement[] = []
  for (const item of items) {
    const row = el('div', 'suggestion')
    const label = el('label')
    const check = el('input')
    check.type = 'checkbox'
    check.checked = item.selected
    check.onchange = () => {
      item.selected = check.checked
      update()
    }
    inputs.push(check)
    const note = el('div', 'fix')
    note.append(el('small', '', tr('第 {n} 行', { n: item.line }) + ' · ' + tr(item.rule)))
    const snippet = el('div', 'snippet')
    const before = el('span', 'before', item.before || '∅')
    const after = el('span', 'after', item.insert === ' ' ? tr('空格') : item.insert || tr('删除'))
    snippet.append(item.left, before, icon(ArrowRight, 12), after, item.right)
    note.append(snippet)
    label.append(check, note)
    const find = btn(tr('定位到第 {n} 行', { n: item.line }), Crosshair, () => {
      close()
      editor.goTo(item.from, item.to)
    })
    row.append(label, find)
    list.append(row)
  }
  master.onchange = () => {
    items.forEach((item, i) => {
      inputs[i].checked = item.selected = master.checked
    })
    update()
  }
  apply.onclick = () => {
    close()
    if (editor.view.state.doc !== original) {
      notify(tr('文稿已更改，请重新检查'))
      return
    }
    const changes = items
      .filter((item) => item.selected)
      .map(({ from, to, insert }) => ({ from, to, insert }))
    editor.view.dispatch({ changes, userEvent: 'input.format', annotations: isolateHistory.of('full') })
    editor.focus()
    notify(tr('已调整 {n} 处，可一次撤销', { n: changes.length }))
  }
  const foot = el('div', 'buttons')
  foot.append(select, spacer(), btn(tr('取消'), undefined, close, '', tr('取消'), 'secondary'), apply)
  content.append(list, foot)
  update()
  show()
}

import { t } from '../i18n'
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search'
import type { EditorView, Panel } from '@codemirror/view'
import { StateField } from '@codemirror/state'
import { ArrowDown, ArrowUp, CaseSensitive, ChevronRight, Regex, WholeWord, X } from 'lucide'
import { iconButton } from './dom'
import { hint, isPreedit, shortcut } from '../keyboard'
import type { SearchPanelState } from './types'

function input(name: string, placeholder: string) {
  const el = document.createElement('input')
  el.name = name
  el.autocomplete = 'off'
  el.spellcheck = false
  el.placeholder = placeholder
  el.setAttribute('aria-label', placeholder)
  return el
}

function createPanel(view: EditorView): Panel {
  const dom = document.createElement('section')
  dom.className = 'cm-search qy-find'
  dom.setAttribute('aria-label', t('查找和替换'))
  const row = document.createElement('div'),
    second = document.createElement('div')
  const field = input('search', t('查找'))
  const replacement = input('replace', t('替换为'))
  field.setAttribute('main-field', 'true')
  const count = document.createElement('output')
  count.setAttribute('aria-live', 'polite')
  let query = getSearchQuery(view.state)
  let found: number[] = [],
    clipped = false,
    timer = 0
  const options = new Map<keyof SearchQuery, HTMLButtonElement>()

  const commit = (extra: Partial<SearchQuery> = {}) => {
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          ...query,
          search: field.value,
          replace: replacement.value,
          ...extra,
        }),
      ),
    })
  }
  function option(
    name: 'caseSensitive' | 'regexp' | 'wholeWord',
    icon: Parameters<typeof iconButton>[0],
    title: string,
  ) {
    const button = iconButton(icon, title, () => {
      commit({ [name]: !query[name] })
      field.focus()
    })
    button.setAttribute('aria-pressed', String(query[name]))
    options.set(name, button)
    return button
  }
  function sync() {
    if (field.value !== query.search) field.value = query.search
    if (replacement.value !== query.replace) replacement.value = query.replace
    for (const [name, button] of options) button.setAttribute('aria-pressed', String(query[name]))
  }
  function updatePosition() {
    const index = found.indexOf(view.state.selection.main.from)
    count.textContent = !query.search
      ? ''
      : !query.valid
        ? t('表达式无效')
        : !found.length
          ? t('未找到')
          : (index === -1 ? '' : index + 1 + ' / ') + found.length + (clipped ? '+' : '')
  }
  function recount() {
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      found = []
      clipped = false
      if (query.valid) {
        const cursor = query.getCursor(view.state)
        for (let match = cursor.next(); !match.done; match = cursor.next()) {
          if (found.length >= 10000) {
            clipped = true
            break
          }
          found.push(match.value.from)
        }
      }
      updatePosition()
    }, 60)
  }
  const expand = iconButton(ChevronRight, t('展开替换'), () => {
    second.hidden = !second.hidden
    expand.setAttribute('aria-expanded', String(!second.hidden))
    if (!second.hidden) replacement.focus()
  })
  expand.classList.add('qy-expand')
  expand.title = t('展开替换') + '  ' + hint('Ctrl H')
  expand.setAttribute('aria-expanded', 'false')
  if (!view.state.readOnly) row.append(expand)
  row.append(
    field,
    count,
    option('caseSensitive', CaseSensitive, t('区分大小写')),
    option('wholeWord', WholeWord, t('全词匹配')),
    option('regexp', Regex, t('正则表达式')),
    iconButton(ArrowUp, t('上一个  Shift + Enter'), () => findPrevious(view)),
    iconButton(ArrowDown, t('下一个  Enter'), () => findNext(view)),
    iconButton(X, t('关闭  Esc'), () => closeSearchPanel(view)),
  )
  second.hidden = true
  second.append(replacement)
  for (const [name, fn] of [
    [t('替换'), replaceNext],
    [t('全部替换'), replaceAll],
  ] as const) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = name
    button.onclick = () => {
      if (!view.state.readOnly && query.valid) fn(view)
    }
    second.append(button)
  }
  dom.append(row)
  if (!view.state.readOnly) dom.append(second)
  dom.oninput = () => commit()
  dom.onkeydown = (event) => {
    if (isPreedit(event)) return
    const binding = shortcut(event)
    if (binding === 'c-f') {
      field.focus()
      field.select()
    } else if (binding === 'c-h') {
      if (!view.state.readOnly && second.hidden) expand.click()
      if (view.state.readOnly || !field.value) field.focus()
      else replacement.focus()
    } else if (event.key === 'Escape') closeSearchPanel(view)
    else if (event.key === 'Enter' && event.target === replacement) replaceNext(view)
    else if (event.key === 'F3' || (event.key === 'Enter' && event.target === field)) {
      if (query.valid) (event.shiftKey ? findPrevious : findNext)(view)
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  sync()
  return {
    dom,
    top: true,
    mount() {
      field.focus()
      field.select()
      recount()
    },
    update(update) {
      const next = getSearchQuery(update.state)
      if (!next.eq(query) || update.docChanged) {
        query = next
        sync()
        recount()
      } else if (update.selectionSet) updatePosition()
    },
    destroy() {
      clearTimeout(timer)
    },
  }
}

// Preserve the real Markdown offsets for F3, replacement and copy. A
// search selection is for reading, not a request to reveal the syntax.
export const searchPreview = StateField.define<'match' | 'keep' | null>({
  create: () => null,
  update(value, tr) {
    if (tr.isUserEvent('select.search') || tr.isUserEvent('input.replace'))
      return tr.selection && !tr.selection.main.empty ? 'match' : 'keep'
    if (!value) return null
    if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) return 'keep'
    if (tr.docChanged || tr.selection) return null
    const query = tr.effects.find((effect) => effect.is(setSearchQuery))?.value
    if (query && query.search !== getSearchQuery(tr.startState).search) return 'keep'
    return value
  },
})

export const findPanel = [search({ createPanel, top: true, literal: true }), searchPreview]

// CodeMirror keeps the query and flags in EditorState. The expansion and
// input selection belong to the panel DOM and need an explicit snapshot.
export function searchPanelState(view: EditorView): SearchPanelState | undefined {
  const panel = view.dom.querySelector('.qy-find')
  if (!panel) return
  const expanded = !!panel.querySelector('.qy-expand[aria-expanded=true]')
  const field = view.root.activeElement
  if (
    !(field instanceof HTMLInputElement) ||
    !panel.contains(field) ||
    (field.name !== 'search' && field.name !== 'replace')
  )
    return { expanded }
  return {
    expanded,
    focus: { name: field.name, start: field.selectionStart ?? 0, end: field.selectionEnd ?? 0 },
  }
}

export function restorePanel(view: EditorView, saved?: SearchPanelState) {
  if (!saved) return
  const panel = view.dom.querySelector('.qy-find')
  if (!panel) return
  if (saved.expanded) panel.querySelector<HTMLButtonElement>('.qy-expand[aria-expanded=false]')?.click()
  const focus = saved.focus
  if (focus) {
    const field = panel.querySelector<HTMLInputElement>('input[name="' + focus.name + '"]')
    field?.focus()
    field?.setSelectionRange(focus.start, focus.end)
  }
}

export function showSearch(view: EditorView, replace: boolean) {
  openSearchPanel(view)
  if (!replace || view.state.readOnly) return true
  view.dom.querySelector<HTMLButtonElement>('.qy-expand[aria-expanded=false]')?.click()
  const search = view.dom.querySelector<HTMLInputElement>('.qy-find input[name=search]')
  if (search && !search.value) search.focus()
  else view.dom.querySelector<HTMLInputElement>('.qy-find input[name=replace]')?.focus()
  return true
}

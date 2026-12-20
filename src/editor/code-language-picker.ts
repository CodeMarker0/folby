import { isolateHistory } from '@codemirror/commands'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { Check, ChevronDown, CodeXml, Search, createElement } from 'lucide'
import { codeLanguage, languageChoices, languageLabel, type CodeChoice } from '../code-languages'
import { limits } from '../diagrams/limits'
import { t } from '../i18n'
import { hint, isPreedit } from '../keyboard'
import { imeActive } from './composition'
import {
  changeLanguage,
  languageAtCursor,
  languageName,
  languageRange,
  typedLanguage,
  type LanguageRange,
} from './code-language-range'
import { metadataEnd } from './metadata'
import { showRenderedDiagram } from './diagram'
import { editorOptions } from './types'
import './code-language.css'

let serial = 0
const smallIcon = (icon: Parameters<typeof createElement>[0], size = 15) =>
  createElement(icon, { width: size, height: size, 'aria-hidden': 'true' })

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const el = document.createElement(tag)
  el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

export function languageButton(view: EditorView, header: HTMLElement, info: string) {
  const token = languageName(info)
  const name = languageLabel(token)
  const button = element('button', 'qy-code-language')
  button.type = 'button'
  button.title = t('代码块语言，当前为 {name}', { name })
  button.setAttribute('aria-label', button.title)
  button.setAttribute('aria-keyshortcuts', 'Alt+ArrowDown')
  button.title += '  ' + hint('Alt + ↓')
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-expanded', 'false')
  button.append(element('span', '', name))
  const extra = info.slice(token.length).trim()
  if (extra) button.append(element('small', 'qy-code-info', extra))
  if (view.state.readOnly) {
    button.disabled = true
    return button
  }
  button.append(smallIcon(ChevronDown, 13))
  button.onmousedown = (event) => event.preventDefault()
  button.onclick = (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!header.isConnected || view.state.readOnly) return
    view.plugin(codeLanguageCompletions)?.open(button, view.posAtDOM(header))
  }
  return button
}

// Both entry points share one listbox. Typing on a fence never steals
// editor focus. Opening the header button adds a dedicated filter field.
class LanguageMenu {
  private readonly lifetime = new AbortController()
  private readonly list = element('div', 'qy-language-list')
  private readonly box: HTMLElement
  private readonly field?: HTMLInputElement
  private readonly control: HTMLElement
  private options: CodeChoice[] = []
  private active = -1
  private composing = false
  private readonly original

  constructor(
    private view: EditorView,
    private range: LanguageRange,
    readonly trigger: HTMLElement | undefined,
    private finish: () => void,
    options?: CodeChoice[],
  ) {
    this.original = view.state.doc
    const id = 'qy-language-' + ++serial
    this.list.id = id
    this.list.setAttribute('role', 'listbox')
    this.list.setAttribute('aria-label', t('代码块语言'))
    this.list.onmousedown = (event) => event.preventDefault()
    const { signal } = this.lifetime
    if (trigger) {
      const dialog = element('dialog', 'qy-language-menu')
      dialog.setAttribute('aria-label', t('代码块语言'))
      dialog.id = id + '-picker'
      this.box = dialog
      const search = element('div', 'qy-language-search')
      const field = (this.field = element('input', ''))
      field.type = 'text'
      field.placeholder = t('搜索或输入语言')
      field.setAttribute('aria-label', field.placeholder)
      field.setAttribute('role', 'combobox')
      field.spellcheck = false
      field.autocomplete = 'off'
      field.autocapitalize = 'none'
      field.maxLength = 64
      field.addEventListener('compositionstart', () => {
        this.composing = true
      })
      field.addEventListener('compositionend', () => {
        this.composing = false
        this.filter(field.value)
      })
      field.oninput = () => {
        if (!this.composing) this.filter(field.value)
      }
      field.onkeydown = (event) => {
        if (this.key(event)) {
          event.stopPropagation()
          event.preventDefault()
        }
      }
      search.append(smallIcon(Search), field)
      const source = element('button', 'qy-language-source')
      source.type = 'button'
      source.append(smallIcon(CodeXml), t('编辑代码块标记'))
      source.onclick = () => this.reveal()
      dialog.onkeydown = (event) => {
        if (event.key === 'Escape' && !isPreedit(event) && !this.composing) {
          event.preventDefault()
          this.cancel()
        }
      }
      dialog.addEventListener('focusout', (event) => {
        if (event.relatedTarget && !dialog.contains(event.relatedTarget as Node)) this.finish()
      })
      dialog.append(search, this.list, source)
      trigger.setAttribute('aria-expanded', 'true')
      trigger.setAttribute('aria-controls', dialog.id)
      this.control = field
    } else {
      this.box = element('div', 'qy-language-menu qy-language-inline')
      this.box.append(this.list, element('span', 'qy-language-hint', t('Tab 补全')))
      this.control = view.contentDOM
    }
    this.control.setAttribute('aria-controls', id)
    this.control.setAttribute('aria-expanded', 'true')
    this.control.setAttribute('aria-autocomplete', 'list')
    document.body.append(this.box)
    this.filter('', options)
    if (this.box instanceof HTMLDialogElement) {
      this.box.show()
      this.field?.focus({ preventScroll: true })
    }
    document.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target as Node
        if (!this.box.contains(target) && (trigger === view.contentDOM || !trigger?.contains(target)))
          this.finish()
      },
      { capture: true, signal },
    )
    window.addEventListener('blur', this.finish, { signal })
    const position = () => this.place()
    view.scrollDOM.addEventListener('scroll', position, { passive: true, signal })
    window.addEventListener('resize', position, { signal })
    window.visualViewport?.addEventListener('resize', position, { signal })
  }

  private place() {
    const view = this.view
    view.requestMeasure({
      key: this,
      read: () => {
        if (!this.ready()) return
        const rect =
          this.trigger === view.contentDOM
            ? view.coordsAtPos(view.state.selection.main.head)
            : (this.trigger?.getBoundingClientRect() ?? view.coordsAtPos(this.range.to))
        if (!rect) return
        const clip = view.scrollDOM.getBoundingClientRect()
        if (rect.bottom < clip.top || rect.top > clip.bottom) return
        const screenHeight = window.visualViewport?.height ?? window.innerHeight
        const below = screenHeight - rect.bottom - 12,
          above = rect.top - 12
        const h = this.box.offsetHeight
        const up = below < h && above > below
        return {
          left: Math.max(8, Math.min(rect.left, window.innerWidth - 8 - this.box.offsetWidth)),
          top: up ? Math.max(8, rect.top - h - 4) : rect.bottom + 4,
          height: Math.max(76, up ? above : below),
        }
      },
      write: (bounds) => {
        if (!this.box.isConnected) return
        if (!bounds) {
          this.finish()
          return
        }
        Object.assign(this.box.style, {
          left: bounds.left + 'px',
          top: bounds.top + 'px',
          maxHeight: bounds.height + 'px',
          opacity: '1',
          pointerEvents: 'auto',
        })
      },
    })
  }

  private filter(query: string, options?: CodeChoice[]) {
    if (!this.box.isConnected) return
    this.active = -1
    this.control.removeAttribute('aria-activedescendant')
    this.options = options ?? languageChoices(query, !!this.trigger)
    const current = codeLanguage(this.range.token)?.id ?? this.range.token
    const rows = this.options.map(({ id, name, custom }, i) => {
      const row = element('div', 'qy-language-row')
      row.id = this.list.id + '-' + i
      row.setAttribute('role', 'option')
      row.setAttribute('aria-label', name)
      row.setAttribute('aria-selected', 'false')
      row.dataset.language = id
      row.append(element('span', '', name))
      if (!custom && id && id !== name.toLowerCase()) row.append(element('small', '', id))
      if (this.trigger && current === id) {
        row.setAttribute('aria-current', 'true')
        row.append(smallIcon(Check, 14))
      }
      row.onclick = () => this.apply(i)
      return row
    })
    if (!rows.length) rows.push(element('div', 'qy-language-empty', t('请输入语言名称或缩写')))
    this.list.replaceChildren(...rows)
    this.list.scrollTop = 0
    this.place()
  }

  private select(index: number) {
    const count = this.options.length
    if (!count) return
    this.list.children[this.active]?.setAttribute('aria-selected', 'false')
    this.active = (index + count) % count
    const row = this.list.children[this.active] as HTMLElement
    row.setAttribute('aria-selected', 'true')
    this.control.setAttribute('aria-activedescendant', row.id)
    row.scrollIntoView({ block: 'nearest' })
  }

  key(event: KeyboardEvent) {
    if (this.composing || isPreedit(event) || event.ctrlKey || event.metaKey || event.altKey)
      return false
    if (event.key === 'Escape') this.cancel()
    else if (event.shiftKey) return false
    else if (event.key === 'ArrowDown') this.select(this.active + 1)
    else if (event.key === 'ArrowUp') this.select(this.active < 0 ? -1 : this.active - 1)
    else if (event.key === 'Enter') {
      if (this.active >= 0) this.apply(this.active)
      else if (this.field) {
        if (this.field.value.trim()) this.apply(0)
        else this.cancel()
      } else {
        // Raw Enter keeps the typed alias and uses the normal fence command.
        this.finish()
        return false
      }
    } else if (event.key === 'Tab' && !this.field) this.apply(Math.max(0, this.active))
    else return false
    return true
  }

  private ready() {
    return (
      this.box.isConnected &&
      (!this.trigger || this.trigger.isConnected) &&
      !this.view.state.readOnly &&
      this.view.state.doc === this.original
    )
  }
  private cancel() {
    this.finish()
    this.trigger?.focus({ preventScroll: true })
  }
  private reveal() {
    if (!this.ready()) return
    this.finish()
    this.view.dispatch({
      selection: { anchor: this.range.from, head: this.range.to },
      scrollIntoView: true,
    })
    this.view.focus()
  }
  private apply(index: number) {
    if (!this.ready() || !this.options[index]) return
    const { id } = this.options[index]
    const { range, view } = this
    const changes = changeLanguage(range, id)
    this.finish()
    if (changes) {
      let render =
        !!this.trigger &&
        range.topLevel &&
        id === 'mermaid' &&
        range.closed &&
        !view.state.facet(editorOptions).source
      let selection: { anchor: number } | undefined
      if (render) {
        const line = view.state.doc.lineAt(range.from)
        const last = view.state.doc.lineAt(range.end)
        const delta = changes.insert.length - (changes.to - changes.from)
        // The user may be setting the type of a newly inserted, empty
        // block. Keep the insertion point there until there is a diagram.
        render =
          last.from - line.to - 2 <= limits.maxSourceLength &&
          !!view.state.sliceDoc(line.to + 1, last.from).trim()
        const outside =
          last.to < view.state.doc.length ? last.to + 1 + delta : Math.max(0, line.from - 1)
        selection = {
          anchor: render ? outside : line.to + delta + (last.number > line.number + 1 ? 1 : 0),
        }
      } else if (!this.trigger) selection = { anchor: changes.from + changes.insert.length }
      view.dispatch({
        changes,
        selection,
        effects: render ? showRenderedDiagram.of(null) : undefined,
        userEvent: 'input.language',
        annotations: isolateHistory.of('full'),
      })
    }
    view.focus()
  }
  destroy() {
    this.lifetime.abort()
    this.trigger?.setAttribute('aria-expanded', 'false')
    this.trigger?.removeAttribute('aria-controls')
    for (const attr of ['aria-activedescendant', 'aria-controls', 'aria-expanded', 'aria-autocomplete'])
      this.control.removeAttribute(attr)
    this.box.remove()
  }
}

class LanguagePicker {
  menu?: LanguageMenu
  constructor(private view: EditorView) {}
  close = () => {
    const menu = this.menu
    this.menu = undefined
    menu?.destroy()
  }
  open(trigger: HTMLButtonElement, marker: number) {
    const same = this.menu?.trigger === trigger
    this.close()
    if (same) return
    const range = languageRange(this.view.state, marker)
    if (range) this.menu = new LanguageMenu(this.view, range, trigger, this.close)
  }
  fromKeyboard() {
    const { state } = this.view
    if (state.readOnly || this.view.composing || state.field(imeActive, false)) return false
    const range = languageAtCursor(state)
    if (!range || range.from < metadataEnd(state)) return false
    this.close()
    this.menu = new LanguageMenu(this.view, range, this.view.contentDOM, this.close)
    return true
  }
  update(update: ViewUpdate) {
    const { state, view } = update
    if (
      update.docChanged ||
      update.selectionSet ||
      update.transactions.some((tr) => tr.reconfigured) ||
      (update.focusChanged && !view.hasFocus && !this.menu?.trigger)
    )
      this.close()
    if (
      !update.docChanged ||
      !view.hasFocus ||
      view.composing ||
      state.field(imeActive, false) ||
      !update.transactions.some((tr) => tr.isUserEvent('input.type'))
    )
      return
    const range = typedLanguage(state)
    if (!range || range.from < metadataEnd(state)) return
    const options = languageChoices(range.token)
    if (options.length) this.menu = new LanguageMenu(view, range, undefined, this.close, options)
  }
  destroy() {
    this.close()
  }
}

export const codeLanguageCompletions = ViewPlugin.fromClass(LanguagePicker, {
  eventHandlers: {
    keydown(event) {
      if (
        event.key === 'ArrowDown' &&
        event.altKey &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isPreedit(event)
      )
        return this.fromKeyboard()
      return this.menu?.key(event) ?? false
    },
  },
})

import DOMPurify from 'dompurify'
import type { Language } from '../lang'
import { labels } from './labels'
import { hint, preview } from './preview'

function enhanceResults(lang: Language) {
  const c = labels[lang]
  const color = () =>
    getComputedStyle(document.documentElement).colorScheme === 'dark' ? 'dark' : 'light'
  const charts = new WeakMap<HTMLElement, string>()
  async function enhance(el: HTMLElement) {
    if (!el.isConnected) return
    const source = charts.get(el) ?? el.textContent!
    const flow = el.classList.contains('flow')
    try {
      if (flow) {
        charts.set(el, source)
        const { renderDiagram } = await import('../../src/diagrams')
        if (!el.isConnected) return
        const theme = color()
        const svg = await renderDiagram(source, { theme })
        if (!el.isConnected || theme !== color()) return
        const image = new Image()
        image.alt = c.graph
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
        el.classList.remove('notice')
        el.replaceChildren(image)
      } else {
        const [{ default: katex }] = await Promise.all([
          import('katex'),
          import('katex/dist/katex.min.css'),
        ])
        if (el.isConnected)
          katex.render(source, el, {
            displayMode: el.classList.contains('math_block'),
            trust: false,
            maxSize: 12,
            maxExpand: 200,
            strict: 'ignore',
          })
      }
    } catch {
      el.classList.add('notice')
      el.textContent = flow ? c.graphError : c.invalid
    }
  }
  function recolor() {
    for (const chart of document.querySelectorAll<HTMLElement>('.result .flow'))
      if (charts.has(chart)) void enhance(chart)
  }
  new MutationObserver(recolor).observe(document.documentElement, { attributeFilter: ['data-theme'] })
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', recolor)
  const watch =
    'IntersectionObserver' in window
      ? new IntersectionObserver(
          (entries) => {
            for (const { target, isIntersecting } of entries)
              if (isIntersecting) {
                watch!.unobserve(target)
                void enhance(target as HTMLElement)
              }
          },
          { rootMargin: '120px' },
        )
      : null
  return (root: HTMLElement, remove = false) => {
    for (const el of root.querySelectorAll<HTMLElement>('.math_inline, .math_block, .flow')) {
      if (remove) watch?.unobserve(el)
      else if (watch) watch.observe(el)
      else void enhance(el)
    }
  }
}

export function enableLessons(lang: Language) {
  const root = document.getElementById('lessons')!
  const c = labels[lang]
  const enhance = enhanceResults(lang)
  const rows = Array.from(root.querySelectorAll('article'))
  const search = root.querySelector<HTMLInputElement>('input[type=search]')!
  const filters = root.querySelectorAll<HTMLButtonElement>('[data-filter]')
  const empty = root.querySelector<HTMLElement>('.empty')!
  const feedback = root.querySelector<HTMLElement>('.lesson-feedback')!
  let category = '0'
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase()
  const index = rows.map((row) =>
    normalize(
      [
        row.id,
        row.dataset.keywords,
        row.querySelector('.usage')!.textContent,
        row.querySelector('textarea')!.defaultValue,
      ].join(' '),
    ),
  )
  function filter() {
    const q = normalize(search.value.trim())
    let count = 0
    rows.forEach((row, i) => {
      row.hidden = (category !== '0' && category !== row.dataset.topic) || !index[i].includes(q)
      if (!row.hidden) count++
    })
    empty.hidden = count !== 0
    filters.forEach((button) =>
      button.setAttribute('aria-pressed', String(category === button.dataset.filter)),
    )
  }
  search.oninput = filter
  filters.forEach(
    (button) =>
      (button.onclick = () => {
        category = button.dataset.filter!
        filter()
      }),
  )
  empty.querySelector('button')!.onclick = () => {
    category = '0'
    search.value = ''
    filter()
    search.focus()
  }
  let toast: number
  function notify(text: string) {
    clearTimeout(toast)
    feedback.textContent = text
    toast = window.setTimeout(() => (feedback.textContent = ''), 1700)
  }
  for (const row of rows) {
    const input = row.querySelector('textarea')!
    const mirror = row.querySelector('pre')!
    const pristine = mirror.cloneNode(true)
    const result = row.querySelector<HTMLElement>('.result')!
    const message = row.querySelector<HTMLElement>('.tip')!
    const reset = row.querySelector<HTMLButtonElement>('[data-reset]')!
    const copy = row.querySelector<HTMLButtonElement>('[data-copy-example]')!
    let delay: number
    let copied: number
    function enableTasks() {
      for (const task of result.querySelectorAll<HTMLInputElement>('.task[data-line]')) {
        task.disabled = false
        task.onchange = () => {
          const lines = input.value.split('\n')
          const line = Number(task.dataset.line)
          lines[line] = lines[line].replace(/\[[ xX]\]/, task.checked ? '[x]' : '[ ]')
          input.value = lines.join('\n')
          update()
          result
            .querySelector<HTMLInputElement>(`.task[data-line="${line}"]`)
            ?.focus({ preventScroll: true })
        }
      }
    }
    function update() {
      clearTimeout(delay)
      const text = input.value
      const dirty = text !== input.defaultValue
      reset.hidden = !dirty
      copy.disabled = !text
      copy.classList.remove('copied')
      if (dirty) mirror.textContent = text
      else mirror.replaceChildren(...Array.from(pristine.cloneNode(true).childNodes))
      message.textContent = hint(text, lang)
      enhance(result, true)
      if (!text.trim()) {
        result.textContent = c.blank
        result.classList.add('notice')
        return
      }
      result.classList.remove('notice')
      const html = preview(text, lang)
      result.replaceChildren(
        DOMPurify.sanitize(html, {
          RETURN_DOM_FRAGMENT: true,
          ALLOWED_TAGS: [
            'p',
            'div',
            'span',
            'strong',
            'em',
            'mark',
            'u',
            's',
            'br',
            'hr',
            'blockquote',
            'code',
            'pre',
            'input',
            'img',
            'ul',
            'ol',
            'li',
            'table',
            'thead',
            'tbody',
            'tr',
            'th',
            'td',
            'sup',
            'section',
          ],
          ALLOWED_ATTR: [
            'class',
            'start',
            'type',
            'checked',
            'disabled',
            'src',
            'alt',
            'width',
            'height',
            'loading',
            'data-line',
          ],
          ALLOW_DATA_ATTR: false,
        }) ?? text,
      )
      enableTasks()
      if (result.querySelector('.flow')) delay = window.setTimeout(() => enhance(result), 350)
      else enhance(result)
    }
    input.oninput = (event) => {
      if (!(event as InputEvent).isComposing) update()
    }
    input.addEventListener('compositionend', update)
    if (input.value !== input.defaultValue) update()
    else enableTasks()
    reset.onclick = () => {
      input.value = input.defaultValue
      update()
      input.focus({ preventScroll: true })
    }
    copy.onclick = async () => {
      const text = input.value
      try {
        await navigator.clipboard.writeText(text)
        clearTimeout(copied)
        copy.classList.add('copied')
        copied = window.setTimeout(() => copy.classList.remove('copied'), 1700)
        notify(c.copied)
      } catch {
        input.focus()
        input.select()
        notify(c.selected)
      }
    }
  }
  enhance(root)
  filter()
}

import type { Language } from '../lang'
import { parse, plainText } from '../../src/publish/parser.ts'
import { labels } from './labels.ts'

// The same parser handles build-time examples and edits. Treat links as text
// and never let a practice snippet start a network request.
export function preview(markdown: string, lang: Language) {
  const c = labels[lang]
  const { md, tokens, env, diagrams } = parse(markdown, (key) => c[key])
  const escape = md.utils.escapeHtml
  const rules = md.renderer.rules
  // Only enable a checkbox when the parser's source line matches the list marker.
  const lines = markdown.split('\n')
  for (const block of tokens) {
    const task = block.children?.[0]
    if (task?.type !== 'task' || !block.map) continue
    const line = block.map[0]
    if (/^\s*[-*+]\s+\[[ xX]\]\s/.test(lines[line])) {
      task.attrSet('data-line', String(line))
      task.attrSet('aria-label', plainText(block.children).trim())
    }
  }
  const checkbox = rules.task!
  rules.task = (tokens, i, ...args) => {
    const task = tokens[i]
    const line = task.attrGet('data-line')
    if (line == null) return checkbox(tokens, i, ...args)
    const label = escape(String(task.attrGet('aria-label') || c.待完成))
    return `<input type="checkbox" class="task" data-line="${line}" aria-label="${label}" disabled${task.content === 'x' ? ' checked' : ''}> `
  }
  rules.heading_open = (tokens, i) => '<div class="sample-' + tokens[i].tag + '">'
  rules.heading_close = () => '</div>'
  rules.link_open = () => '<span class="sample-link">'
  rules.link_close = () => '</span>'
  rules.image = (tokens, i) => {
    const token = tokens[i]
    const alt = escape(plainText(token.children))
    return token.attrGet('src') === 'lake.webp'
      ? '<img loading="lazy" src="/lake.webp" width="2172" height="724" alt="' + alt + '">'
      : '<span class="notice">' + c.missing + '</span>'
  }
  rules.math_inline = rules.math_block = (tokens, i) =>
    '<span class="' + tokens[i].type + '">' + escape(tokens[i].content) + '</span>'
  const fence = rules.fence!
  rules.fence = (tokens, i, ...args) =>
    diagrams.includes(tokens[i])
      ? '<span class="flow">' + escape(tokens[i].content) + '</span>'
      : fence(tokens, i, ...args)
  return md.renderer.render(tokens, md.options, env)
}

export function hint(source: string, lang: Language) {
  const c = labels[lang]
  if (/^[＃＊－＞～！｜｀＝]|[＊～｀＝]{2}|^(?:#+|[-+])　/m.test(source)) return c.half
  if (/^(?:#{1,6}(?!#)|[-+]|\d+\.)(?=[\p{L}\p{N}])/mu.test(source)) return c.gap
  if (/^(\*\*|~~|==)(?: .+|.+ )\1$/.test(source)) return c.tight
  return ''
}

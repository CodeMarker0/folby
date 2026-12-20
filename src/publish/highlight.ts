import hljs from 'highlight.js/lib/common'
import powershell from 'highlight.js/lib/languages/powershell'
import { highlightCode, tagHighlighter, tags } from '@lezer/highlight'
import type { LanguageDescription } from '@codemirror/language'
import type { Token } from 'markdown-it'
import { codeLanguage, languageToken } from '../code-languages'

hljs.registerLanguage('powershell', powershell)

const maxCode = 131072
const palette = tagHighlighter([
  { tag: [tags.keyword, tags.modifier, tags.meta, tags.processingInstruction], class: 'hljs-keyword' },
  { tag: [tags.string, tags.regexp, tags.inserted, tags.attributeValue], class: 'hljs-string' },
  { tag: [tags.literal, tags.number, tags.bool, tags.atom, tags.deleted], class: 'hljs-number' },
  {
    tag: [
      tags.className,
      tags.typeName,
      tags.tagName,
      tags.propertyName,
      tags.attributeName,
      tags.heading,
      tags.function(tags.variableName),
    ],
    class: 'hljs-type',
  },
  { tag: tags.comment, class: 'hljs-comment' },
])

// For languages outside the small highlight.js bundle, load only the
// installed editor grammars the document actually uses. User-supplied tags
// are lookup keys only and never form paths or module specifiers.
export async function prepareCode(tokens: Token[], signal?: AbortSignal) {
  const needed = new Set<LanguageDescription>()
  for (const token of tokens) {
    if (token.type !== 'fence' || !token.info || token.content.length > maxCode) continue
    const name = token.info.trim().split(/\s+/, 1)[0]
    const entry = languageToken.test(name) ? codeLanguage(name) : undefined
    if (entry?.grammar && !entry.grammar.support && !hljs.getLanguage(entry.id))
      needed.add(entry.grammar)
  }
  for (const grammar of needed) {
    if (signal?.aborted) return
    await grammar.load().catch(() => undefined)
  }
}

export function highlight(code: string, language: string) {
  if (!language || code.length > maxCode) return ''
  // Normalise the same extensions and short names as the editor. Use a
  // shell grammar for shell code, not the terminal transcript grammar.
  const entry = codeLanguage(language)
  const id = entry?.id ?? language
  if (!id) return ''
  try {
    if (hljs.getLanguage(id)) return hljs.highlight(code, { language: id, ignoreIllegals: true }).value
    const parser = entry?.grammar?.support?.language.parser
    if (!parser) return ''
    const parts: string[] = []
    highlightCode(
      code,
      parser.parse(code),
      palette,
      (text, classes) => {
        const safe = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
        parts.push(classes ? '<span class="' + classes + '">' + safe + '</span>' : safe)
      },
      () => parts.push('\n'),
    )
    return parts.join('')
  } catch {
    // The caller always escapes unhighlighted text.
    return ''
  }
}

import hljs from 'highlight.js/lib/common'
import powershell from 'highlight.js/lib/languages/powershell'

hljs.registerLanguage('powershell', powershell)

export function highlight(code: string, language: string) {
  if (language && code.length <= 131072 && hljs.getLanguage(language)) {
    return hljs.highlight(code, { language, ignoreIllegals: true }).value
  }
  return ''
}

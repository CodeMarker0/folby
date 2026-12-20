// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { languageChoices } from '../src/code-languages'
import { exportHtml } from '../src/publish'

it('publishes each selectable grammar as offline, inert, lossless code', async () => {
  const languages = languageChoices('').filter((lang) => lang.id && lang.id !== 'mermaid')
  const source = 'doc = "<script>1</script> & <img src=x onerror=bad()>"\n  # 夜 🌙\n'
  const input = languages.map((lang) => '~~~' + lang.id + ' title\n' + source + '~~~').join('\n\n')
  const { html, warnings } = await exportHtml(input)
  expect(warnings).toEqual([])
  const result = new DOMParser().parseFromString(html, 'text/html')
  expect(result.querySelector('script, img, link, iframe, [onerror]')).toBeNull()
  const snippets = result.querySelectorAll('pre > code')
  expect(snippets).toHaveLength(languages.length)
  for (const [i, lang] of languages.entries()) {
    expect(snippets[i].textContent, lang.name).toBe(source)
    expect(snippets[i].previousElementSibling?.textContent, lang.name).toBe(lang.id)
  }
}, 30000)

it('highlights common aliases and locally loaded grammars with no active document code', async () => {
  const samples = [
    ['py', 'def run(): pass'],
    ['rs', 'fn main() {}'],
    ['py3', 'return "文稿"'],
    ['docker', 'FROM alpine:3.20'],
    ['postgres', 'SELECT * FROM t WHERE id = 42'],
    ['nginx', 'server { listen 8080; }'],
    ['dart', 'class Hello { String title = "hello"; }'],
    ['vue', '<template><p>hello</p></template>'],
    ['pwsh', 'Write-Host "hello"'],
  ]
  const input = samples.map(([id, source]) => '~~~' + id + '\n' + source + '\n~~~').join('\n\n')
  const { html } = await exportHtml(input)
  const result = new DOMParser().parseFromString(html, 'text/html')
  const snippets = result.querySelectorAll('pre > code')
  expect(snippets).toHaveLength(samples.length)
  for (const [i, [id, source]] of samples.entries()) {
    expect(snippets[i].querySelector('[class^=hljs-]'), id).not.toBeNull()
    expect(snippets[i].textContent).toBe(source + '\n')
  }
})

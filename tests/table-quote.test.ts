// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { quotePrefix } from '../src/table-quote'
import { exportHtml } from '../src/publish'

it('distinguishes one-line table quotes from escapes and numeric comparisons', () => {
  for (const text of ['>10', '>=3', '>>', '>', '>   ', '\\> 原文', '1 > 2', '&gt; text'])
    expect(quotePrefix(text)).toBe('')
  expect(quotePrefix('> 引语')).toBe('> ')
  expect(quotePrefix('>文字')).toBe('>')
  expect(quotePrefix('> 2026 年')).toBe('> ')
})

it('publishes cell quotes with references and escaped text in HTML and print layouts', async () => {
  const doc = [
    '# 标题',
    '',
    '| 左 | 右 |',
    '| --- | --- |',
    '| > **引语** [参见][id] | > 2026 年[^1] |',
    '| \\> 原文 | >10 |',
    '| &gt; 原文 | >=2 |',
    '| > <b>text</b> | `> code` |',
    '',
    '[id]: #标题',
    '[^1]: 脚注',
  ].join('\n')
  const { html } = await exportHtml(doc)
  const page = new DOMParser().parseFromString(html, 'text/html')
  const quotes = page.querySelectorAll('td > blockquote')
  expect(quotes).toHaveLength(3)
  expect(quotes[0].querySelector('strong')?.textContent).toBe('引语')
  expect(quotes[0].querySelector('a')?.getAttribute('href')).toBe('#h-标题')
  expect(quotes[1].querySelector('.footnote-ref')).toBeTruthy()
  expect(quotes[2].querySelector('b')).toBeNull()
  expect(quotes[2].textContent).toContain('<b>text</b>')
  expect(page.querySelector('td code')?.textContent).toBe('> code')
  expect(Array.from(page.querySelectorAll('tbody tr:nth-child(2) td'), (td) => td.textContent)).toEqual([
    '> 原文',
    '>10',
  ])
})

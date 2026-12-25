// @vitest-environment jsdom
import { test, expect } from 'vitest'
import { analyze } from '../src/analysis'
import { indexAnchors } from '../src/editor/anchors'
import { scan } from '../src/preflight/scan'
import { exportHtml } from '../src/publish'

test('anchors work in prose and table cells without changing the outline', () => {
  const text = [
    '[go](#concepts) [笔记](#%E7%AC%94%E8%AE%B0)',
    '',
    '<a id="concepts"></a>',
    '',
    '# 两个概念',
    '',
    '| A | B |',
    '|---|---|',
    "| <a name='笔记'></a>结果 | 1 |",
    '',
    '## <a id=road></a>路线',
  ].join('\n')
  const found = indexAnchors(text, 0)
  expect(found.get('concepts')).toBe(text.indexOf('# 两个概念'))
  expect(found.get('笔记')).toBe(text.indexOf('<a name='))
  expect(found.get('road')).toBe(text.indexOf('<a id=road'))
  expect(analyze(text).headings.map((h) => h.label)).toEqual(['两个概念', '路线'])
  expect(scan(text).issues.filter((i) => i.code === 'anchor')).toEqual([])
})
test('code, escaped examples, comments, front matter and active HTML are not destinations', () => {
  const header = '---\ntitle: <a id="front"></a>\n---\n'
  const text =
    header +
    [
      '`<a id="inline"></a>`',
      '',
      '~~~html',
      '<a id="code"></a>',
      '~~~',
      '',
      '<!-- <a id="comment"></a> -->',
      '',
      '\\<a id="escaped"></a>',
      '',
      '<a id="event" onclick="alert(1)"></a>',
      '',
      '<a id="href" href="https://example.com"></a>',
      '',
      '<a id="content">keep this text</a>',
      '',
      '[bad](#inline)',
    ].join('\n')
  expect([...indexAnchors(text, header.length)]).toEqual([])
  expect(scan(text).issues.filter((i) => i.code === 'anchor')).toHaveLength(1)
})
test('exported HTML remaps custom anchors and never emits arbitrary HTML attributes', async () => {
  const source = [
    '[jump](#concepts) [unicode](#%E7%AB%A0)',
    '',
    '<a id="concepts"></a>',
    '',
    '## Details',
    '',
    '<a name="concepts"></a>',
    '',
    '<A NAME="章"></A>',
    '',
    '<a id="secret" onmouseover="alert(1)"></a>',
    '',
    '`<a id="code"></a>`',
  ].join('\n')
  const { html } = await exportHtml(source)
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const targets = [...doc.querySelectorAll('span[id^="anchor-"]')]
  expect(targets).toHaveLength(2)
  expect(doc.querySelector('a[href="#anchor-1"]')?.textContent).toBe('jump')
  expect(doc.querySelector('a[href="#anchor-2"]')?.textContent).toBe('unicode')
  expect(doc.querySelector('[onmouseover],#code,#secret')).toBeNull()
  expect(doc.querySelector('code')?.textContent).toContain('<a id="code"></a>')
  expect(indexAnchors(source, 0).get('concepts')).toBe(source.indexOf('## Details'))
})

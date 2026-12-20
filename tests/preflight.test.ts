import { describe, test, expect } from 'vitest'
import { scan, portableText, collectAssets } from '../src/preflight/scan'

const ticks = String.fromCharCode(96)
const fence = ticks.repeat(3)
const cover = 'img/插图 封面.webp'
const inventory = new Map([
  [cover, { ok: true, extension: 'webp' }],
  ['x.png', { ok: true, extension: 'png' }],
])
describe('portable Markdown packages', () => {
  test('ignores front matter, escaped content, code, math and unused definitions', () => {
    const source = [
      '---',
      'title: ![title](x.png)',
      '---',
      '# Hello',
      '',
      ticks + '![inline](x.png)' + ticks,
      '$![math](x.png)$',
      '',
      '$$',
      '![ignored](x.png)',
      '$$',
      '',
      fence + 'md',
      '![code](x.png)',
      fence,
      '',
      '    ![indent](x.png)',
      '',
      '\\![escaped](x.png)',
      '',
      '[unused]: x.png',
      '',
      '![link](<' + cover + '> "a title")',
      '',
      '[![nested](x.png)](https://example.com)',
      '',
    ].join('\n')
    const plan = scan(source)
    expect(plan.images).toBe(2)
    const assets = collectAssets(plan.refs, inventory)
    expect(assets.map((a) => a.name)).toEqual(['image-001.webp', 'image-002.png'])
    const portable = portableText(source, plan.refs, assets)
    expect(portable).toBe(
      source
        .replace(cover, 'assets/image-001.webp')
        .replace('[nested](x.png)', '[nested](assets/image-002.png)'),
    )
  })
  test('updates a used reference once, keeps titles and Unicode, and leaves missing files intact', () => {
    const source = [
      '![a][I] ![i][] ![I]',
      '![two](x.png)',
      '![gone](missing.png)',
      '',
      '[i]: <' + cover + '> "原图"',
      '',
      '[unrelated]: x.png',
      '![three](<' + cover + '>)',
      '',
    ].join('\n')
    const plan = scan(source)
    expect(plan.images).toBe(6)
    const assets = collectAssets(plan.refs, inventory)
    expect(assets).toEqual([
      { src: cover, name: 'image-001.webp' },
      { src: 'x.png', name: 'image-002.png' },
    ])
    expect(portableText(source, plan.refs, assets)).toBe(
      source
        .replaceAll(cover, 'assets/image-001.webp')
        .replace('[two](x.png)', '[two](assets/image-002.png)'),
    )
    expect(() => portableText('changed\\n' + source, plan.refs, assets)).toThrow('STALE')
  })
  test('disallows injected path components and stale offsets', () => {
    const source = '![one](x.png)'
    const { refs } = scan(source)
    expect(() => portableText(source, refs, [{ src: 'x.png', name: '../hidden' }])).toThrow('STALE')
    expect(() => portableText(source, refs, [{ src: 'x.png', name: 'image-001.svg?x' }])).toThrow(
      'STALE',
    )
  })
  test('YAML stripping keeps UTF-16 offsets on the original document including emoji', () => {
    const text = '---\ntitle: 🌲\n---\n\n✍🏻 早安\n\n![图](x.png)\n'
    const { refs } = scan(text)
    expect(refs[0]).toMatchObject({ from: text.indexOf('!'), urlFrom: text.indexOf('x.png'), line: 7 })
  })
})
describe('pre-publication checks', () => {
  test('normalizes decomposed Unicode heading links and underline markup', () => {
    expect(scan('## <u>Café</u>\n\n[visit](#Cafe%CC%81)').issues).toEqual([])
  })
  test('verifies anchors, duplicate headings, nesting and missing image descriptions', () => {
    const text = [
      '# Intro',
      '',
      '[jump](#intro)',
      '[link](#不存在)',
      '[link](#%E7%AB%A0%E8%8A%82)',
      '',
      '### 章节',
      '',
      '### 章节',
      '',
      '![](x.png)',
    ].join('\n')
    const { issues } = scan(text)
    expect(issues.map((i) => [i.code, i.line]).sort()).toEqual([
      ['alt', 11],
      ['anchor', 4],
      ['heading', 9],
      ['section', 7],
    ])
  })
  test('collects Mermaid content without the fence and detects an unfinished closing fence', () => {
    const contents = 'flowchart LR\n A-->B'
    const text = [
      fence + 'mermaid',
      contents,
      fence,
      '',
      '~~~mmd',
      'pie',
      ' "A": 2',
      '~~~',
      '',
      fence + 'ts',
      'foo',
    ].join('\n')
    const { charts, issues } = scan(text)
    expect(charts[0].source).toBe(contents)
    expect(charts[1].source).toBe('pie\n "A": 2')
    expect(issues.map((i) => i.code)).toEqual(['unclosed'])
  })
  test('never submits an external URL to local checks or exposes its private query', () => {
    const plan = scan(
      '![a](https://x.example.com/p?token=SECRET) ![b](file:///tmp/secret) ![c](data:image/png;base64,TEST) [page](other.md#section) [ext](https://example.com) ![d](../x.png)',
    )
    expect(plan.external).toBe(1)
    expect(plan.data).toBe(1)
    expect(JSON.stringify(plan)).not.toContain('SECRET')
    expect(plan.refs.map((l) => [l.kind, l.src])).toEqual([
      ['document', 'other.md#section'],
      ['image', '../x.png'],
    ])
    expect(plan.issues.map((i) => i.code)).toEqual(['offline', 'unsupported', 'outside'])
  })
  test('documents above the link budget are reported as incomplete', () => {
    const plan = scan('![a](x.png)\n\n'.repeat(5100))
    expect(plan.incomplete).toBe(true)
    expect(plan.issues.at(-1)?.code).toBe('truncated')
  })
  test('long repeated references deduplicate without mutating the active text', () => {
    const text = '段落 ![a](x.png)\n\n'.repeat(1200)
    const { refs } = scan(text)
    const assets = collectAssets(refs, inventory)
    expect(assets).toHaveLength(1)
    expect(portableText(text, refs, assets)).toBe(text.replaceAll('x.png', 'assets/image-001.png'))
  })
})

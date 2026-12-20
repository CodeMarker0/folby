import { expect, it, describe } from 'vitest'
import { analyze, Manuscript, outlineDelta, processor, type Edit } from '../src/analysis'
import { type Heading } from '../src/document'
const paragraph = '中文段落 **多语种** Open-source software.\n\n'
const quote = '> 写作与阅读需要留白。\n'
const section = '## 枝叶\n\n- [ ] 暂存\n- [x] 完成\n' + paragraph.repeat(17) + quote + '异地\n----\n'
function edit(s: string, edits: Edit[]) {
  for (const e of edits.slice().reverse()) s = s.slice(0, e.from) + e.insert + s.slice(e.to)
  return s
}
describe('incremental manuscript analysis', () => {
  it('handles empty, mixed-script and non-BMP text without counting UTF-16 halves as individual characters', () => {
    expect(analyze('').words).toBe(0)
    expect(analyze('ab 中文 👩\n')).toMatchObject({ words: 3, characters: 5 })
    expect(analyze('---\n第一段\n\n第二段\n---\n').words).toBe(6)
    expect(analyze('---\ntitle: 这是元数据\n---\n# 这是正文').words).toBe(4)
  })
  it('recomputes a small piece after a single edit to a long file', () => {
    const t = section.repeat(1400)
    const doc = new Manuscript(t)
    const first = doc.analyze()
    expect(doc.scanned).toBe(t.length)
    const mid = t.indexOf('段落', t.length / 2)
    doc.apply([{ from: mid, to: mid + 2, insert: '新段落' }])
    const next = doc.analyze()
    expect(next.words).toBe(first.words + 1)
    expect(doc.scanned).toBeLessThan(t.length / 30)
    expect(next.total).toBe(2800)
    expect(next.done).toBe(1400)
    expect(next.headings).toHaveLength(2800)
  })
  it('carries fence, metadata and Setext state over chunk boundaries and reverses it on deletion', () => {
    const t = '---\ntitle: hello\n---\n' + '中'.repeat(8185) + '\n=====\n' + section.repeat(60)
    const doc = new Manuscript(t)
    const initial = doc.analyze()
    const start = t.indexOf('##')
    doc.apply([{ from: start, to: start, insert: '~~~\n' }])
    expect(doc.analyze().headings).toEqual(initial.headings.slice(0, 1))
    doc.apply([{ from: start, to: start + 4, insert: '' }])
    expect(doc.analyze()).toEqual(initial)
    doc.apply([{ from: 0, to: t.length, insert: '' }])
    expect(doc.analyze()).toEqual(analyze(''))
    doc.apply([{ from: 0, to: 0, insert: t }])
    expect(doc.analyze()).toEqual(initial)
  })
  it('matches an independent full pass after 300 seeded, multi-region edits', () => {
    let seed = 3957856
    const pick = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed % n
    }
    let text = section.repeat(46)
    const doc = new Manuscript(text)
    doc.analyze()
    const inserts = [
      '',
      '\n\n',
      '你好 world',
      '## 🌱\n',
      '\n---\n',
      '\n$$\n',
      '\n~~~\n',
      '\n- [ ] 测试\n',
      '\n---\nname: demo\n---\n',
      '\n====\n',
      'a'.repeat(32),
      '·',
    ]
    for (let i = 0; i < 300; i++) {
      const a = pick((text.length / 2) | 0),
        b = ((text.length / 2) | 0) + pick((text.length / 2) | 0)
      const changes = [{ from: a, to: a + pick(17), insert: inserts[pick(inserts.length)] }]
      if (i % 8 === 0 && b > a + 17)
        changes.push({
          from: b,
          to: Math.min(b + pick(17), text.length),
          insert: inserts[pick(inserts.length)],
        })
      doc.apply(changes)
      text = edit(text, changes)
      expect(doc.analyze(), 'edit ' + i).toEqual(analyze(text))
    }
  })
  it('sends only changed headings with offsets for the remainder and resets after a lost base', () => {
    const text = section.repeat(160)
    const process = processor()
    const old = process({ id: 'x', version: 5, text })
    const edits = [{ from: 0, to: 0, insert: '# 新增章节\n\n' }]
    const next = process({ id: 'x', base: 5, version: 6, edits })
    if (!('stats' in old && 'stats' in next && next.delta)) throw Error('no outline delta')
    expect(next.stats.headings).toHaveLength(1)
    const { prefix, remove, chars, lines } = next.delta
    const prev = old.stats.headings
    const tail = prev
      .slice(prefix + remove)
      .map((h) => ({ ...h, pos: h.pos + chars, line: h.line + lines }))
    const merged = [...prev.slice(0, prefix), ...next.stats.headings, ...tail]
    expect(merged).toEqual(analyze(edit(text, edits)).headings)
    expect(process({ id: 'x', base: 5, version: 7, edits })).toMatchObject({ reset: true })
    expect(process({ id: 'z', base: 6, version: 7, edits })).toMatchObject({ reset: true })
  })
  it('never merges repeated labels whose positions do not shift together', () => {
    const old = analyze(section.repeat(15)).headings
    const next: Heading[] = old.map((h, i) => ({ ...h, pos: h.pos + (i < 7 ? 0 : i < 11 ? 4 : 7) }))
    const window = outlineDelta(old, next)
    expect(window.prefix).toBe(7)
    expect(window.insert).toHaveLength(4)
    expect(window.chars).toBe(7)
  })
})

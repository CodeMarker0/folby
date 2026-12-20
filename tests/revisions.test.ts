import { expect, it, describe } from 'vitest'
import { diff, emphasize, replacements, type Difference } from '../src/revisions/diff'
function apply(original: string, old: string, d: Difference, partial = false) {
  let i = 0,
    prev = 0
  let out = ''
  for (const c of d.changes) {
    expect(c.from).toBeGreaterThanOrEqual(i)
    expect(c.savedFrom).toBeGreaterThanOrEqual(prev)
    if (!partial) expect(original.slice(i, c.from)).toBe(old.slice(prev, c.savedFrom))
    i = c.to
    prev = c.savedTo
  }
  i = 0
  for (const c of replacements(original, old, d.changes)) {
    out += original.slice(i, c.from) + c.insert
    i = c.to
  }
  return out + original.slice(i)
}
describe('revision history', () => {
  it('restores individual edits without discarding unrelated paragraphs', () => {
    const a = '# 晚安\n\n改过的开头。\n\n锚点\n\n新的结尾。\n',
      b = '# 早安\n\n原稿。\n\n锚点\n\n原结尾。\n'
    const { changes } = diff(a, b)
    expect(changes.length).toBe(3)
    expect(changes.map((c) => c.line)).toEqual([1, 3, 7])
    expect(apply(a, b, { changes: [changes[1]], grouped: false }, true)).toBe(
      '# 晚安\n\n原稿。\n\n锚点\n\n新的结尾。\n',
    )
  })
  it('handles repeated lines, final newlines, blank documents and input across UTF-16 boundaries', () => {
    for (const a of ['', '\n', '文本', '文本\n', 'a\n\n', '🌊\n𠀀\n', '$$\na\n$$', 'a\n'.repeat(400)])
      for (const b of ['', '\n', '🌊\n𠀀', 'b\n', '\n\na', 'x\n'.repeat(250)])
        expect(apply(a, b, diff(a, b))).toEqual(b)
    expect(emphasize('有人🌱来', '有人🍂来')).toEqual(['有人', '🌱', '来'])
  })
  it('round-trips 1,000 deterministic edit sequences', () => {
    let seed = 77
    const pick = (n: number) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n
    const line = () => ['a', '   ', '', '乙', '丙', '𠀀', '📘', '## 你好', '  尾注  '][pick(9)]
    for (let i = 0; i < 1000; i++) {
      const rows = Array.from({ length: pick(60) }, line)
      const a = rows.join('\n')
      for (let k = 0; k < 5; k++)
        rows.splice(pick(rows.length + 1), pick(5), ...Array.from({ length: pick(4) }, line))
      const b = rows.join('\n')
      expect(apply(a, b, diff(a, b))).toBe(b)
    }
  })
  it('uses sparse anchors to identify independent corrections far apart in a large file', () => {
    const rows = Array.from({ length: 65000 }, (_, i) => (i % 2 ? '' : '第 ' + i + ' 段'))
    const a = rows.join('\n')
    rows[10] = '新句子'
    rows[650] = '另一段'
    rows[63002] = '最后一个改动'
    const b = rows.join('\n')
    const result = diff(a, b)
    expect(result.grouped).toBe(false)
    expect(result.changes).toHaveLength(3)
    expect(apply(a, b, result)).toEqual(b)
  })
  it('bounds unrelated snapshots, huge line counts and overlapping patches', () => {
    const a = 'line 1\n'.repeat(6000),
      b = 'line 2\n'.repeat(6000)
    const result = diff(a, b)
    expect(result.grouped).toBe(true)
    expect(apply(a, b, result)).toBe(b)
    expect(diff('\n'.repeat(221000), '').grouped).toBe(true)
    expect(() => replacements(a, b, [result.changes[0], result.changes[0]])).toThrow()
  })
})

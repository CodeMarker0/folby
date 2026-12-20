import { it, expect } from 'vitest'
import { proof } from '../src/proof'
it('keeps exact UTF-16 positions and proposes typography edits', () => {
  const t = '🌿今天用Rust写作,试一试！  \n你好  世界。。'
  const edits = proof(t)
  expect(edits.map((x) => x.rule)).toEqual([
    '中西文间距',
    '中西文间距',
    '中文标点',
    '多余空格',
    '连续标点',
  ])
  expect(edits.at(-1)?.selected).toBe(false)
  let out = t
  for (const it of edits.reverse()) out = out.slice(0, it.from) + it.insert + out.slice(it.to)
  expect(out).toBe('🌿今天用 Rust 写作，试一试！  \n你好世界。')
})
it('accounts for supplementary Han prefixes and adjacent insertions', () => {
  const source = '𠀀A甲B𠀀,汉  ！'
  const edits = proof(source)
  expect(edits.map((x) => x.from)).toEqual([2, 3, 4, 5, 7, 9])
  expect(edits.map((x) => x.insert)).toEqual([' ', ' ', ' ', ' ', '，', ''])
})
it('leaves code, math, metadata, links and hard line breaks alone', () => {
  const t = [
    '---',
    'title: 你好Rust',
    '---',
    '~~~js',
    '你好JS',
    '~~~',
    '$$',
    '你好123',
    '$$',
    '[你好World](docs/文1.md)',
    '|内容A|列B|',
    '    中文A',
    '甲  ',
    '乙',
  ].join('\n')
  expect(proof(t)).toHaveLength(0)
  expect(proof('字A'.repeat(3000))).toHaveLength(200)
})

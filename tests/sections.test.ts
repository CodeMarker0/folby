import { expect, it } from 'vitest'
import { analyze } from '../src/document'
import { moveSection, sectionEnd } from '../src/sections'

const doc = '前言\n\n# 甲\n\n## 甲一\n\n正文\n### 子标题\n\n## 甲二\n\n# 乙\n\n## 乙一'
it('can move parent and child as one unit', () => {
  const { headings } = analyze(doc)
  expect(sectionEnd(headings, 0)).toBe(4)
  const result = moveSection(doc, headings, 0, 1)!
  expect(result.changes.insert).toBe('# 乙\n\n## 乙一\n\n# 甲\n\n## 甲一\n\n正文\n### 子标题\n\n## 甲二')
  const changed = doc.slice(0, result.changes.from) + result.changes.insert
  expect(changed.slice(result.selection.anchor)).toMatch(/^# 甲/)
  expect(changed.length).toBe(doc.length)
})
it('never swaps across a parent and preserves the final newline', () => {
  const { headings } = analyze(doc)
  expect(moveSection(doc, headings, 1, -1)).toBeUndefined()
  expect(moveSection(doc, headings, 3, 1)).toBeUndefined()
  const result = moveSection(doc + '\n', headings, 4, -1)!
  expect(result.changes.insert.endsWith('甲二\n')).toBe(true)
  expect(result.selection.anchor).toBe(4)
})

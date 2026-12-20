import { expect, test } from 'vitest'
import { analyze } from '../src/analysis'
import { Branches, parentHeading } from '../src/branches'

const text = '# Part I\n\n## A\n\n### A1\n\n## B\n\n# Part II\n\n## C'
test('outline folds are nested, stable across edits, and do not affect the source', () => {
  const rows = analyze(text).headings
  const f = new Branches()
  expect(f.visible(rows)).toBe(rows)
  f.set(rows, 1, true)
  f.set(rows, 0, true)
  expect(f.visible(rows).map((h) => h.label)).toEqual(['Part I', 'Part II', 'C'])
  f.set(rows, 0, false)
  expect(f.visible(rows).map((h) => h.label)).toEqual(['Part I', 'A', 'B', 'Part II', 'C'])
  const now = analyze('# Index\n\n' + text).headings
  expect(f.visible(now, rows).map((h) => h.label)).toEqual(['Index', 'Part I', 'A', 'B', 'Part II', 'C'])
  expect(parentHeading(rows, 2)).toBe(1)
  expect(parentHeading(rows, 4)).toBe(-1)
  expect(rows).toHaveLength(6)
  f.clear()
  expect(f.visible(rows)).toBe(rows)
})
test('renamed branches expand and empty loading placeholders retain fold state', () => {
  const rows = analyze(text).headings
  const f = new Branches()
  f.set(rows, 1, true)
  f.visible([])
  expect(f.visible(rows)).toHaveLength(5)
  expect(f.visible(analyze(text.replace('## A', '## New')).headings, rows)).toHaveLength(6)
  expect(f.size).toBe(0)
})

import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { markdownSupport } from '../src/editor/language'
import { pictureAt, imageChange } from '../src/editor/image-move'
import { moveTablePart, parseTable, movedIndex } from '../src/editor/table-model'

describe('Markdown table reordering', () => {
  const source =
    'Name | Sum | Pic\n:---- | ---: | :---:\n甲\\|乙 | $a+b$ | ![图](<a b.png>)\n| only |\n| > quote | `xyz` | last |'
  it('only permutes body lines, never header or delimiter', () => {
    const lines = source.split('\n')
    expect(moveTablePart(source, 'row', 3, 1)).toBe(
      [lines[0], lines[1], lines[4], lines[2], lines[3]].join('\n'),
    )
    for (const [from, to] of [
      [0, 1],
      [2, 0],
      [3, 3],
      [1, -1],
      [4, 1],
    ])
      expect(moveTablePart(source, 'row', from, to)).toBe(source)
  })
  it('includes alignment, missing cells, images, quotes and escaped pipes', () => {
    const next = moveTablePart(source, 'column', 0, 2)
    expect(next.split('\n').slice(0, 3)).toEqual([
      'Sum | Pic | Name',
      '---: | :---: | :----',
      '$a+b$ | ![图](<a b.png>) | 甲\\|乙',
    ])
    expect(parseTable(next).rows[2].map((cell) => cell.text)).toEqual(['', '', 'only'])
    expect(parseTable(next).rows[3][2].text).toEqual('> quote')
  })
  it('retains leading and trailing empty cells and escaped backslashes', () => {
    for (const tail of ['a | | b', 'x | y\\|z | a\\', 'a|b|# c', 'a|b|> quote', '|a|b||', '|x|  |y|']) {
      const src = '| A | B | C |\n|---|---|---|\n' + tail
      for (const from of [0, 1, 2])
        for (const to of [0, 1, 2]) {
          const old = parseTable(src).rows[1]
          const next = parseTable(moveTablePart(src, 'column', from, to)).rows[1]
          expect(next).toHaveLength(3)
          for (let i = 0; i < 3; i++) expect(next[movedIndex(i, from, to)].text).toBe(old[i].text)
        }
    }
  })
})

describe('image move edits', () => {
  const image = '![x](x.png)'
  function move(source: string, at: number) {
    const from = source.indexOf(image)
    const state = EditorState.create({ doc: source, extensions: markdownSupport })
    const span = pictureAt(state, from)!
    const change = imageChange(state.doc, span, { at, prefix: '', suffix: '\n\n' })
    return change && state.update(change).newDoc.toString()
  }
  it('keeps a wrapped hyperlink and preserves its title', () => {
    const wrapper = '[' + image + '](https://example.org "link")'
    expect(move('Start\n\n' + wrapper, 0)).toBe(wrapper + '\n\nStart')
  })
  it('keeps a first or final empty cell in tables lacking outer pipes', () => {
    for (const line of [image + ' | last', 'first | ' + image]) {
      const next = move('Start\n\nA | B\n--- | ---\n' + line, 0)!
      const row = parseTable(next.slice(next.indexOf('A | B'))).rows[1]
      expect(row.map((c) => c.text)).toEqual(line.startsWith(image) ? ['', 'last'] : ['first', ''])
    }
  })
  it('does not move a picture onto its own source range', () => {
    expect(move(image + '\n\nx', 1)).toBeUndefined()
  })
})

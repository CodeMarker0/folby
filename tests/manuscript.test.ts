import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { documentMarkdown, structure } from '../src/editor/manuscript'
import { referenceContext, references } from '../src/editor/references'

const chapter = '## 章节\n\n| 题目 | 参考 |\n| --- | --- |\n| **正文** | [阅读][id] |\n\n'
function manuscript() {
  return EditorState.create({
    doc: chapter.repeat(1000) + '[id]: https://example.org/',
    extensions: [structure, documentMarkdown],
  })
}

describe('manuscript viewport', () => {
  it('keeps the next section parseable after a speculative viewport returns to the start', () => {
    const state = manuscript()
    const target = 110 * chapter.length
    // A full parse request consumes the deferred suffix, but a large
    // viewport is bounded around the caret at the beginning of the file.
    const initial = ensureSyntaxTree(state, state.doc.length)!
    expect(initial.resolve(target + 3, 1).name).toBe('Document')
    const next = ensureSyntaxTree(state, target + chapter.length)!
    expect(next.resolve(target + 3, 1).name).toBe('ATXHeading2')
    expect(next.resolve(target + chapter.indexOf('正文'), 1).name).toBe('StrongEmphasis')
  })

  it('reuses table references across window changes and discards them after edits', () => {
    const state = manuscript()
    const defs = references(state, 0)
    expect(defs.links.get('id')).toBe('https://example.org/')
    ensureSyntaxTree(state, 110 * chapter.length)
    const moved = state.update({}).state
    expect(syntaxTree(moved)).not.toBe(syntaxTree(state))
    expect(referenceContext(moved)).toBe(referenceContext(state))
    expect(references(moved, 0)).toBe(defs)
    const edited = moved.update({ changes: { from: moved.doc.length, insert: 'new' } }).state
    expect(references(edited, 0).links.get('id')).toBe('https://example.org/new')
  })
})

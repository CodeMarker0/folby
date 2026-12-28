import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { activeCommands, format, replaceSelected } from '../src/editor/commands'
import { blockDecorations } from '../src/editor/decorations'
import { markdownSupport } from '../src/editor/language'
import { typing } from '../src/editor/typing'
import { escapeCell, parseRow, parseTable } from '../src/editor/table'
import { type EditorCommand } from '../src/editor/types'

const state = (doc: string, anchor = 0, head = anchor) =>
  EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [markdownSupport, typing, blockDecorations],
  })
function apply(s: EditorState, action: EditorCommand, value?: string) {
  const spec = format(s, action, value)!
  expect(spec).not.toBeNull()
  return s.update(spec).state
}

describe('inline Markdown commands', () => {
  const styles = ['bold', 'italic', 'strike', 'highlight'] as const
  const type = (s: EditorState, text: string) =>
    s.update({ ...s.replaceSelection(text), userEvent: 'input.type' }).state

  it('switches all 16 combinations independently, in any order, without edits', () => {
    for (let bits = 0; bits < 16; bits++) {
      const enabled = styles.filter((_, i) => bits & (1 << i))
      const base = state('')
      const armed = enabled.reduce(applyStyle, base)
      expect(armed.doc).toBe(base.doc)
      expect(armed.selection.main.head).toBe(0)
      expect(activeCommands(armed)).toEqual(new Set(enabled))
      const typed = type(armed, '文字')
      expect(activeCommands(typed)).toEqual(new Set(enabled))
      expect(type([...enabled].reverse().reduce(applyStyle, base), '文字').doc.eq(typed.doc)).toBe(true)
      for (const order of [enabled, [...enabled].reverse()]) {
        const empty = order.reduce(applyStyle, armed)
        expect(activeCommands(empty).size).toBe(0)
        expect(type(empty, '普通').doc.toString()).toBe('普通')
        let off = typed
        const remaining = new Set(enabled)
        for (const style of order) {
          off = apply(off, style)
          remaining.delete(style)
          expect(off.doc.eq(typed.doc)).toBe(true)
          expect(activeCommands(off)).toEqual(remaining)
          expect(activeCommands(type(off, '后续'))).toEqual(remaining)
        }
        expect(type(off, '普通').doc.toString()).toBe(typed.doc.toString() + '普通')
      }
    }
    function applyStyle(s: EditorState, mark: EditorCommand) {
      return apply(s, mark)
    }
  })

  it('cancels unused styles on movement and Enter without editing surrounding Markdown', () => {
    const armed = apply(state('甲乙', 1), 'bold')
    expect(type(armed, '字').doc.toString()).toBe('甲**字**乙')
    const moved = armed.update({ selection: { anchor: 2 } }).state
    expect(type(moved, '字').doc.toString()).toBe('甲乙字')
    const newline = type(armed, '\n')
    expect(type(newline, '字').doc.toString()).toBe('甲\n字乙')
    expect(type(type(armed, ' '), '字').doc.toString()).toBe('甲 **字**乙')
    expect(activeCommands(state('**正文**', 6)).has('bold')).toBe(false)
    expect(activeCommands(state('**正文**', 0)).has('bold')).toBe(false)
  })

  it('carries remaining styles when switching off the outside of nested markup', () => {
    const marked = type(apply(apply(state(''), 'highlight'), 'bold'), '甲')
    const next = type(apply(marked, 'highlight'), '乙')
    expect(next.doc.toString()).toBe('==**甲**==**乙**')
    expect(activeCommands(next)).toEqual(new Set(['bold']))
  })

  it('never erases user-written delimiters or mistakes typed stars for the opening pair', () => {
    const backspace = (s: EditorState) => {
      const head = s.selection.main.head
      return s.update({
        changes: { from: head - 1, to: head },
        selection: { anchor: head - 1 },
        userEvent: 'delete.backward',
      }).state
    }
    expect(backspace(state('**a**', 3)).doc.toString()).toBe('****')
    const inserted = type(apply(state(''), 'bold'), 'a**b')
    expect(backspace(inserted).doc.toString()).toBe('**a****')
  })

  it.each([
    ['bold', '**字**'],
    ['italic', '*字*'],
    ['strike', '~~字~~'],
    ['underline', '<u>字</u>'],
    ['highlight', '==字=='],
    ['code', '`字`'],
    ['math', '$字$'],
  ] as const)('%s wraps and unwraps only the target text', (command, expected) => {
    const start = state('测试 字。\n\n结尾', 3, 4)
    const changed = apply(start, command)
    expect(changed.doc.toString()).toEqual('测试 ' + expected + '。\n\n结尾')
    const { from, to } = changed.selection.main
    expect(changed.sliceDoc(from, to)).toEqual('字')
    expect(activeCommands(changed).has(command)).toBe(true)
    expect(apply(changed, command).doc.toString()).toEqual(start.doc.toString())
  })

  it('preserves leading/trailing spaces and surrogate pairs', () => {
    const changed = apply(state('甲  🌊   乙', 1, 8), 'bold')
    expect(changed.doc.toString()).toBe('甲  **🌊**   乙')
    expect(changed.selection.main.to - changed.selection.main.from).toBe(2)
  })

  it('leaves a completed span at the closing delimiter', () => {
    const end = apply(state('**写作**', 4), 'bold')
    expect(end.doc.toString()).toBe('**写作**')
    expect(end.selection.main.head).toBe(6)
  })

  it('selectively unwraps nested emphasis', () => {
    expect(apply(state('***abc***', 3, 6), 'bold').doc.toString()).toBe('*abc*')
    expect(apply(state('***abc***', 3, 6), 'italic').doc.toString()).toBe('**abc**')
  })

  it('does not mistake bold characters for italic delimiters', () => {
    expect(apply(state('**字**', 2, 3), 'italic').doc.toString()).toBe('***字***')
  })

  it('quotes an inline code span with embedded backticks', () => {
    expect(apply(state('a`b', 0, 3), 'code').doc.toString()).toBe('``a`b``')
  })

  it('links selected URLs and escapes special alt text and filenames', () => {
    const url = 'https://example.com/a'
    const result = apply(state(url, 0, url.length), 'link')
    expect(result.doc.toString()).toBe('[链接文字](' + url + ')')
    expect(apply(state('山[水]', 0, 4), 'image', '图/湖 上(2).png').doc.toString()).toBe(
      '![山\\[水\\]](<图/湖 上(2).png>)',
    )
  })

  it('protects read-only state', () => {
    const s = EditorState.create({ doc: '只读', extensions: [EditorState.readOnly.of(true)] })
    expect(format(s, 'bold')).toBeNull()
  })
})

describe('line commands and insertion ranges', () => {
  it('converts headings and preserves the selected characters', () => {
    const one = apply(state('## 标题', 3, 5), 'h1')
    expect(one.doc.toString()).toBe('# 标题')
    expect(one.selection.main.from).toBe(2)
    expect(one.selection.main.to).toBe(4)
    expect(apply(one, 'paragraph').doc.toString()).toBe('标题')
    expect(apply(one, 'h1').doc.toString()).toBe('标题')
  })

  it('formats full lines, skips empty lines and excludes an unselected final line', () => {
    const s = apply(state('一\n二\n\n三\n四', 0, 7), 'ordered')
    expect(s.doc.toString()).toBe('1. 一\n2. 二\n\n3. 三\n四')
    expect(apply(s, 'ordered').doc.toString()).toBe('一\n二\n\n三\n四')
  })

  it('keeps checkbox status and list nesting when adding tasks', () => {
    const text = '- [x] 甲\n  - 乙\n- 丙'
    const s = apply(state(text, 0, text.length), 'task')
    expect(s.doc.toString()).toBe('- [x] 甲\n  - [ ] 乙\n- [ ] 丙')
    expect(apply(s, 'task').doc.toString()).toBe('甲\n  乙\n丙')
  })

  it('uses longer code fences if content contains backticks', () => {
    const source = '示例\n```\n内容'
    const s = apply(state(source, 0, source.length), 'codeBlock', 'md')
    expect(s.doc.toString()).toBe('````md\n' + source + '\n````\n')
  })

  it('inserts requested table dimensions as a self-contained block', () => {
    const s = apply(state('正文', 2), 'table', '2x3')
    expect(s.doc.toString()).toBe('正文\n\n| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |\n')
    expect(s.selection.main.head).toBe(s.doc.length)
    expect(s.field(blockDecorations).size).toBe(1)
    expect(apply(state(''), 'table', '1x1').doc.toString()).toBe('| 列 1 |\n| --- |\n')
  })

  it('normalizes pasted text and clamps selection offsets', () => {
    const before = state('文', 1)
    const after = before.update(replaceSelected(before, '字\r\n下行', -1, 100)).state
    expect(after.doc.toString()).toBe('文字\n下行')
    expect([after.selection.main.from, after.selection.main.to]).toEqual([1, 5])
  })
})

describe('incremental Markdown rendering', () => {
  it('does not confuse escaped symbols, dollar prices or code with math', () => {
    const tree = syntaxTree(state('`$money$` $5 and $6, \\$no$, $a+b$, $x$2')).toString()
    expect(tree.match(/InlineMath/g)).toHaveLength(1)
  })

  it('parses display math without consuming the next heading', () => {
    const s = state('$$\nx^2\n$$\n# 标题\n\n$$ x + 1 $$\n\n结尾')
    expect(syntaxTree(s).toString()).toBe(
      'Document(DisplayMath,ATXHeading1(HeaderMark),DisplayMath,Paragraph)',
    )
    expect(s.field(blockDecorations).size).toBe(2)
    expect(s.update({ selection: { anchor: 4 } }).state.field(blockDecorations).size).toBe(1)
  })

  it('reveals front matter only when editing valid metadata', () => {
    const s = state('---\ntitle: 文档\n---\n\n# 正文')
    expect(s.field(blockDecorations).size).toBe(1)
    expect(s.update({ selection: { anchor: 4 } }).state.field(blockDecorations).size).toBe(0)
    expect(state('---\n正文\n---\n').field(blockDecorations).size).toBe(0)
  })

  it('formats a new paragraph after properties without editing the closing delimiter', () => {
    for (const delimiter of ['---', '...']) {
      const doc = '---\ntitle: Lake\n' + delimiter
      const s = state(doc, doc.length)
      expect(activeCommands(s)).toEqual(new Set())
      expect(apply(s, 'h2').doc.toString()).toBe(doc + '\n## ')
      expect(apply(s, 'bullet').doc.toString()).toBe(doc + '\n- ')
    }
  })

  it('keeps distant blocks after edits in a balanced syntax tree', () => {
    const long = '文字\n\n'.repeat(200)
    let s = state(long + '| a |\n|---|\n\n' + long + '$$x$$\n')
    ensureSyntaxTree(s, s.doc.length)
    for (let index = 0; index < 10; index++) {
      s = s.update({ changes: { from: 1, insert: '甲' } }).state
      expect(s.field(blockDecorations).size).toBe(2)
    }
    const at = s.doc.toString().indexOf('a')
    s = s.update({ selection: { anchor: at } }).state
    expect(s.field(blockDecorations).size).toBe(1)
    s = s.update({ selection: { anchor: 0 } }).state
    expect(s.field(blockDecorations).size).toBe(2)
  })

  it('leaves pathological sparse tables as virtualized source', () => {
    const source = '| a |\n| --- |\n' + '|'.repeat(1500) + '\n'
    expect(state(source).field(blockDecorations).size).toBe(0)
  })

  it('detects new table separators made by joining previously plain lines', () => {
    const s = state('行一 | 行二\n---\n|---\n值一 | 值二\n')
    expect(s.field(blockDecorations).size).toBe(0)
    const at = s.doc.line(2).to
    const t = s.update({ changes: { from: at, to: at + 1 } }).state
    expect(t.field(blockDecorations).size).toBe(1)
  })

  it('keeps an empty formula editable', () => {
    expect(state('前言\n\n$$\n\n$$\n').field(blockDecorations).size).toBe(0)
  })
})

describe('editable tables', () => {
  it('counts only unescaped delimiters at odd and even backslash boundaries', () => {
    const prefix = '🙂 前文\r\n'
    for (let n = 0; n <= 12; n++) {
      const path = '路径' + '\\'.repeat(n)
      const row = '| ' + path + '|数据 | 末列 |'
      const cells = parseRow(row, prefix.length)
      expect(cells.map((cell) => cell.text)).toEqual(
        n % 2 ? [path + '|数据', '末列'] : [path, '数据', '末列'],
      )
      for (const { from, to, text } of cells) expect((prefix + row).slice(from, to)).toBe(text)
      const escaped = escapeCell(path + '|数据')
      expect(escapeCell(escaped)).toBe(escaped)
      expect(parseRow('| ' + escaped + ' | 末列 |', 0)).toHaveLength(2)
    }
  })

  it('leaves padded cells virtual until the user types in a short row', () => {
    const source = '| 列一 | 列二 | 列三 |\n|:---|:---:|---:|\n| 短行 |\n姓名\\|代号\n| 填充 ||  |'
    const { rows, width } = parseTable(source)
    expect(width).toBe(3)
    expect(rows.map((row) => row.length)).toEqual([3, 1, 1, 3])
    expect(rows[2][0].text).toBe('姓名\\|代号')
    for (const row of rows)
      for (const { from, to, text } of row) expect(source.slice(from, to)).toBe(text)
    expect(rows[3][1].from).toBe(source.indexOf('||') + 1)
  })

  it('tracks offsets with optional outer bars, escaped pipes and empty cells', () => {
    const text = '甲 | 乙 | 丙\n:---|:---:|---:\n| 一\\|二 |   | 三 |'
    const table = parseTable(text)
    expect(table.width).toBe(3)
    expect(table.rows[1].map((cell) => cell.text)).toEqual(['一\\|二', '', '三'])
    for (const row of [...table.rows, table.separator]) {
      for (const cell of row) expect(text.slice(cell.from, cell.to)).toBe(cell.text)
    }
    const empty = table.rows[1][1]
    expect(empty.from).toBe(empty.to)
    expect(text.slice(empty.from - 1, empty.to + 1)).toBe('  ')
  })

  it('escapes literal pipes and collapses pasted line breaks', () => {
    expect(escapeCell('x|y\\|z\r\na')).toBe('x\\|y\\|z a')
    expect(escapeCell('a\\\\|b')).toBe('a\\\\\\|b')
  })
})

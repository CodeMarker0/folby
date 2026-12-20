import { test, expect, type Page } from '@playwright/test'
import type { EditorOptions, MarkdownEditor } from '../src/editor'

declare global {
  interface Window {
    tableEditor: MarkdownEditor
    tableChanges: string[]
  }
}

const header = '| a | b |'
const separator = '\n| --- | --- |\n'
const emptyRow = '|  |  |'
const table = header + separator + emptyRow + '\n\n'
const bodyInput = '.qy-table tr:nth-child(2) td:first-child input'
const source = (page: Page) => page.evaluate(() => window.tableEditor.text)
const changes = (page: Page) => page.evaluate(() => window.tableChanges)
const jump = (page: Page, text: string, cursor = text.length) =>
  page.evaluate(
    ([sample, pos]) => {
      const editor = window.tableEditor
      editor.setText(sample, pos)
      editor.focus()
      let previous = editor.view.state.doc
      window.tableChanges = []
      editor.configure({
        onSelection(selection) {
          if (selection.from !== editor.selection.from || selection.to > editor.text.length)
            throw new Error('Caret desynchronized from the active document')
        },
        onChange(text, delta) {
          if (!delta || delta.length !== previous.length) throw new Error('Missing or stale delta')
          previous = delta.apply(previous)
          if (previous.toString() !== text || !previous.eq(editor.view.state.doc))
            throw new Error('Table mutation desynchronized the editor')
          window.tableChanges.push(text)
        },
      })
    },
    [text, cursor] as const,
  )

let errors: string[]
test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      /CodeMirror|RangeError|TypeError|delta|desynchronized/.test(message.text())
    )
      errors.push(message.text())
  })
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, () => {})
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="UTF-8">
    <link rel="icon" href="data:,"><script type="module" src="/@vite/client"></script>
    <style>html,body,#editor{height:100%;margin:0}:root{--paper-width:720px;
    --font-size:17px;--line-height:1.85;--font-body:system-ui;--font-heading:system-ui;
    --font-mono:monospace;--text:#252525;--border:#ccc;--bg:#fff;--accent:#d65c3b}</style>
    <body><div id="editor"></div></body></html>`)
  await page.evaluate(async () => {
    const path = '/src/editor/index.ts'
    const mod: typeof import('../src/editor') = await import(path)
    window.tableEditor = new mod.MarkdownEditor(document.getElementById('editor')!)
  })
})
test.afterEach(() => expect(errors).toEqual([]))

test('typing a header and Enter gives a separate undo step and a focused first data cell', async ({
  page,
}) => {
  await jump(page, '')
  await page.keyboard.type(header)
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe(table)
  await expect(page.locator(bodyInput)).toBeFocused()
  await expect(page.locator('.qy-table th')).toHaveText(['a', 'b'])
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(header)
  await expect(page.locator('.cm-content')).toBeFocused()
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(header.length)
  await page.keyboard.press('Control+Shift+z')
  await expect(page.locator(bodyInput)).toBeFocused()
  expect(await source(page)).toBe(table)
  await page.keyboard.insertText('甲')
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('乙')
  const filled = table.replace(emptyRow, '| 甲 | 乙 |')
  expect(await source(page)).toBe(filled)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(table.replace(emptyRow, '| 甲 |  |'))
  await page.keyboard.press('Control+y')
  expect(await source(page)).toBe(filled)
  await page.keyboard.press('Escape')
  await page.keyboard.insertText('后文')
  expect(await source(page)).toBe(filled + '后文')
  await expect(page.locator('.qy-table tr')).toHaveCount(2)
})

test('preserves header spelling, GFM escape parity, indentation and blank cells', async ({ page }) => {
  for (const [row, width] of [
    ['|时间|地点|', 2],
    ['| 姓名 || *城市* |', 3],
    ['  | **A** | B |  ', 2],
    [String.raw`| 甲\|乙 | 丙 |`, 2],
    [String.raw`| a\\|b |c|`, 3],
    [String.raw`| a\\\|b |c|`, 2],
    ['| `CODE` | [x](file.md) |', 2],
    ['| | 🏕️ | 夏 | 旅 |', 4],
  ] as const) {
    await jump(page, row)
    await page.keyboard.press('Enter')
    const pad = /^ */.exec(row)![0]
    expect(await source(page), row).toBe(
      row + '\n' + pad + '|' + ' --- |'.repeat(width) + '\n' + pad + '|' + '  |'.repeat(width) + '\n\n',
    )
    await expect(page.locator(bodyInput)).toBeFocused()
    await expect(page.locator('.qy-table th')).toHaveCount(width)
  }
})

test('protects neighboring paragraphs, reuses empty lines and supports repeated undo and redo', async ({
  page,
}) => {
  for (const [before, after, following] of [
    ['前文\n', '\n后文', '\n后文'],
    ['前文\n\n', '\n\n后文', '\n后文'],
    ['', '\n后文', '\n后文'],
    ['前文\n', '\n', ''],
    ['', '\n\n', ''],
    ['', '\n\n\n后文', '\n后文'],
    ['', '\n\n\n\n后文', '\n\n后文'],
  ]) {
    const original = before + header + after
    await jump(page, original, before.length + header.length)
    const result = (before ? '前文\n\n' : '') + table + following
    await page.keyboard.press('Enter')
    for (let i = 0; i < 2; i++) {
      expect(await source(page), original).toBe(result)
      await expect(page.locator(bodyInput)).toBeFocused()
      await page.evaluate(() => window.tableEditor.command('undo'))
      expect(await source(page)).toBe(original)
      expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(
        before.length + header.length,
      )
      await expect(page.locator('.cm-content')).toBeFocused()
      await page.evaluate(() => window.tableEditor.command('redo'))
    }
    await expect(page.locator(bodyInput)).toBeFocused()
    await page.keyboard.insertText('A')
    expect(await source(page)).toBe(result.replace(emptyRow, '| A |  |'))
    await page.keyboard.press('Escape')
    await page.keyboard.insertText('继续')
    expect(await source(page)).toBe(result.replace(emptyRow + '\n\n', '| A |  |\n\n继续'))
    await expect(page.locator('.qy-table tr')).toHaveCount(2)
  }
})

test('Esc preserves an existing table and exits a resized new table into its own paragraph', async ({
  page,
}) => {
  for (const original of [table.trimEnd(), table.trimEnd() + '\n', table, table + '后文']) {
    await jump(page, '前文\n\n' + original, 0)
    await page.locator('.qy-table td').first().click()
    await page.keyboard.press('Escape')
    await expect(page.locator('.cm-content')).toBeFocused()
    expect(await changes(page)).toEqual([])
    expect(await source(page)).toBe('前文\n\n' + original)
  }
  await jump(page, header)
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('甲')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('乙')
  await page.getByRole('button', { name: '在右侧插入列' }).click()
  await page.keyboard.insertText('丙')
  await expect(page.locator('.qy-table th')).toHaveCount(3)
  const resized = await source(page)
  expect(resized).toContain('| 乙 | 丙 |  |\n\n')
  await page.keyboard.press('Escape')
  expect(await source(page)).toBe(resized)
  await page.keyboard.insertText('后文')
  expect(await source(page)).toBe(resized + '后文')
  await expect(page.locator('.qy-table tr')).toHaveCount(3)
})

test('leaves Enter alone in code, formulas, front matter, lists and existing tables', async ({
  page,
}) => {
  for (const [before, after] of [
    ['```md\n', '\n```'],
    ['~~~md\n', '\n~~~'],
    ['    ', ''],
    ['$$\n', '\n$$'],
    ['---\nname: demo\n', '\n---\n'],
    ['<!--\n', '\n-->'],
    ['> 引用\n', ''],
    ['- 项目\n  ', ''],
    ['', separator + '| 数据 | 数据 |'],
    ['| 第一 | 第二 |' + separator, ''],
  ]) {
    const sample = before + header + after
    await jump(page, sample, before.length + header.length)
    await page.keyboard.press('Enter')
    const current = await source(page)
    expect(current, sample).not.toContain(emptyRow)
    expect(current.split('\n').length, sample).toBe(sample.split('\n').length + 1)
  }
})

test('incomplete, escaped and ambiguous rows, modified Enter and selection stay ordinary text', async ({
  page,
}) => {
  for (const row of [
    '| 内容 |',
    '|a|b',
    'a|b|',
    '| --- | :---: |',
    '|| |',
    '前文 | a | b |',
    String.raw`| a | b \|`,
    String.raw`| a \| b |`,
    '｜ 甲 ｜ 乙 ｜',
    '|' + ' a |'.repeat(101),
  ]) {
    await jump(page, row)
    await page.keyboard.press('Enter')
    expect(await source(page), row).toBe(row + '\n')
  }
  await jump(page, header)
  await page.keyboard.press('Shift+Enter')
  expect(await source(page)).toBe(header + '\n')
  for (const key of ['Control+Enter', 'Alt+Enter', 'Meta+Enter']) {
    await jump(page, header)
    await page.keyboard.press(key)
    expect(await source(page)).not.toContain(separator)
  }
  await jump(page, header, 3)
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe('| a\n| b |')
  await jump(page, header)
  await page.evaluate(() => window.tableEditor.goTo(2, window.tableEditor.text.length))
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe('| \n')
})

test('source and read-only modes preserve native behavior, including a switch after creation', async ({
  page,
}) => {
  const config = (options: EditorOptions) =>
    page.evaluate((options) => window.tableEditor.configure(options), options)
  await jump(page, header)
  await config({ source: true })
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe(header + '\n')
  await page.keyboard.press('Control+z')
  await config({ source: false, readOnly: true })
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe(header)
  await config({ readOnly: false })
  await page.keyboard.press('Enter')
  await expect(page.locator(bodyInput)).toBeFocused()
  await config({ source: true })
  await expect(page.locator('.cm-content')).toBeFocused()
  expect(await source(page)).toBe(table)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(header)
  await page.keyboard.press('Control+Shift+z')
  expect(await source(page)).toBe(table)
  await expect(page.locator('.qy-table')).toHaveCount(0)
})

test('IME confirmation leaves the header intact, data cells commit escaped text and cancel safely', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Requires Chromium IME emulation')
  const cdp = await page.context().newCDPSession(page)
  const candidate = (text: string) =>
    cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  const confirm = async (text: string) => {
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      code: 'Enter',
      key: 'Process',
      windowsVirtualKeyCode: 229,
    })
    await cdp.send('Input.insertText', { text })
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      code: 'Enter',
      key: 'Process',
      windowsVirtualKeyCode: 229,
    })
  }
  const start = '| 名称 | '
  const row = start + '描述 |'
  const grid = row + separator + emptyRow + '\n\n'
  await jump(page, start)
  await candidate('miaoshu')
  await candidate('描述 |')
  await confirm('描述 |')
  expect(await changes(page)).toEqual([row])
  await page.keyboard.press('Enter')
  await expect(page.locator(bodyInput)).toBeFocused()
  expect(await source(page)).toBe(grid)
  await candidate('pin')
  await candidate('')
  expect(await changes(page)).toEqual([row, grid])
  await candidate('qiyexiezuo')
  await confirm('栖页|写作')
  const filled = grid.replace(emptyRow, '| 栖页\\|写作 |  |')
  expect(await changes(page)).toEqual([row, grid, filled])
  await page.keyboard.press('Escape')
  await candidate('zhengwen')
  await confirm('正文，继续。')
  expect(await changes(page)).toEqual([row, grid, filled, filled + '正文，继续。'])
  await expect(page.locator('.qy-table tr')).toHaveCount(2)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(filled)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(grid)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(row)
})

test('immediately converts a typed header near the end of a long manuscript', async ({ page }) => {
  const prefix = '## 段落\n\n正文内容\n\n'.repeat(3000)
  await jump(page, prefix)
  await page.keyboard.insertText(header)
  await page.keyboard.press('Enter')
  expect((await source(page)).slice(-table.length)).toBe(table)
  await expect(page.locator(bodyInput)).toBeFocused()
  await page.keyboard.insertText('甲')
  expect((await source(page)) === prefix + table.replace(emptyRow, '| 甲 |  |')).toBe(true)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  expect((await source(page)) === prefix + header).toBe(true)
})

test('immediate jumps into distant code and math keep the would-be header literal', async ({ page }) => {
  for (const fence of ['~~~markdown', '$$']) {
    const prefix = '# 示例\n\n' + fence + '\n' + '任意内容\n'.repeat(6500)
    const tail = '\n' + (fence === '$$' ? fence : '~~~') + '\n\n正文'
    const sample = prefix + header + tail
    await jump(page, sample, prefix.length + header.length)
    await page.keyboard.press('Enter')
    expect((await source(page)) === prefix + header + '\n' + tail).toBe(true)
    await page.keyboard.press('Control+z')
    expect((await source(page)) === sample).toBe(true)
  }
})

test('a missing cell accepts continuous typing without rewriting the other cells', async ({ page }) => {
  const prefix = '说明\n\n| 第一 | 第二 | 第三 |\n|:---|:---:|---:|\n'
  const suffix = '\n| **保留** | x\\|y | z |\n\n结尾'
  for (const [original, expanded] of [
    ['| C |', '| C |  | '],
    ['| C', '| C |  | '],
    ['甲\\|乙', '甲\\|乙 |  | '],
    ['x|y|', 'x|y| '],
    ['x | y', 'x | y | '],
  ]) {
    const sample = prefix + original + suffix
    await jump(page, sample, 0)
    await page.locator('.qy-table td').nth(2).click()
    await page.keyboard.type('ab|cd')
    const result = prefix + expanded + 'ab\\|cd |' + suffix
    expect(await source(page), original).toBe(result)
    await expect(page.locator('td input')).toHaveValue('ab|cd')
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(sample)
    await expect(page.locator('td input')).toBeFocused()
    await page.keyboard.press('Control+Shift+z')
    await page.keyboard.insertText('！')
    expect(await source(page)).toBe(result.replace('ab\\|cd', 'ab\\|cd！'))
  }
})

test('row and column history restores the original cell, focus and selection', async ({ page }) => {
  const sample = '前言\n\n' + table.replace(emptyRow, '| 甲 | 乙丙 |') + '\n结尾'
  await jump(page, sample, 0)
  const field = page.locator('.qy-table input')
  const cells = page.locator('.qy-table td')
  await cells.last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Tab')
  const grown = sample.replace('乙丙 |', '乙丙 |\n' + emptyRow)
  expect(await source(page)).toBe(grown)
  await expect(cells.nth(2).locator('input')).toBeFocused()
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(sample)
  await expect(cells.last().locator('input')).toBeFocused()
  expect(await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([
    1, 1,
  ])
  await page.keyboard.press('Control+Shift+z')
  await page.keyboard.insertText('丁')
  expect(await source(page)).toBe(grown.replace(emptyRow, '| 丁 |  |'))
  await page.getByRole('button', { name: '在右侧插入列' }).click()
  const wide = await source(page)
  await expect(page.locator('.qy-table th')).toHaveCount(3)
  await page.keyboard.press('Control+z')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('丁')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(grown)
  await page.keyboard.press('Control+y')
  await page.keyboard.press('Control+y')
  expect(await source(page)).toBe(wide)
  for (const name of ['删除当前行', '删除当前列']) {
    await expect(cells.nth(4).locator('input')).toBeFocused()
    await page.getByRole('button', { name }).click()
    expect(await source(page)).not.toBe(wide)
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(wide)
  }
  await expect(cells.nth(4).locator('input')).toBeFocused()
  await page.keyboard.press('Escape')
  await page.keyboard.insertText('新段落')
  expect(await source(page)).toBe(wide.replace('\n结尾', '新段落\n结尾'))
})

test('whitespace-only history updates the field and the exact source selection', async ({ page }) => {
  const sample = '前言\n\n' + table.replace(emptyRow, '| 甲 | 乙 |')
  await jump(page, sample, 0)
  const field = page.locator('td input')
  await page.locator('.qy-table td').last().click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' ')
  expect(await source(page)).toBe(sample.replace('乙', '乙 '))
  await page.keyboard.press('Control+z')
  await expect(field).toHaveValue('乙')
  await page.keyboard.press('Control+Shift+z')
  await expect(field).toHaveValue('乙 ')
  await page.getByRole('button', { name: '居中', exact: true }).click()
  await expect(field).toHaveValue('乙 ')
  await page.keyboard.insertText('新|值')
  const edited = sample.replace('乙', '乙 新\\|值').replace('| --- | --- |', '| --- | :---: |')
  expect(await source(page)).toBe(edited)
  await page.keyboard.press('Home')
  await page.keyboard.insertText('  ')
  await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 7))
  await page.evaluate(() => window.tableEditor.configure({ source: true }))
  expect(await page.evaluate(() => window.tableEditor.selection.text)).toBe('乙 新\\|值')
  expect(await source(page)).toBe(edited.replace('乙', '  乙'))
})

test('a short-row IME draft survives punctuation, source mode and a tab snapshot', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Requires Chromium IME emulation')
  const sample = '前文\n\n' + header + separator + '| 短 |\n\n尾声'
  const result = sample.replace('| 短 |', '| 短 | 中文\\|标记， |')
  await jump(page, sample, 0)
  await page.locator('.qy-table td').last().click()
  const session = await page.context().newCDPSession(page)
  const candidate = (text: string) =>
    session.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    })
  await candidate('quxiao')
  await candidate('')
  expect(await changes(page)).toEqual([])
  await candidate('zhongwen')
  await session.send('Input.insertText', { text: '中文|标记' })
  await page.keyboard.insertText('，')
  expect(await source(page)).toBe(result)
  await candidate('weiba')
  await candidate('尾巴')
  const saved = await page.evaluate(() => {
    const editor = window.tableEditor
    editor.finishComposition()
    editor.configure({ source: true })
    const state = editor.snapshot()
    editor.setText('另一个标签')
    editor.restore(state)
    editor.focus()
    return [
      editor.text,
      editor.view.state.doc.toString(),
      window.tableChanges.at(-1),
      editor.selection.from,
    ]
  })
  const complete = result.replace('，', '，尾巴')
  expect(saved).toEqual([complete, complete, complete, complete.indexOf('尾巴') + 2])
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(result)
  await page.keyboard.press('Control+y')
  expect(await source(page)).toBe(complete)
})

test('pasting a CRLF table preserves plain Markdown through cell input and undo', async ({ page }) => {
  const prefix = '前言\n\n'
  const markdown = '| 指标 | 纪要 |\n| --- | --- |\n| 初值 | *详情* |\n\n'
  await jump(page, prefix)
  const handled = await page.evaluate(
    (text) => {
      const clipboard = new DataTransfer()
      clipboard.setData('text/plain', text)
      clipboard.setData('text/html', '<table><tr><td>无关内容</td></tr></table>')
      const event = new ClipboardEvent('paste', {
        clipboardData: clipboard,
        bubbles: true,
        cancelable: true,
      })
      window.tableEditor.view.contentDOM.dispatchEvent(event)
      return event.defaultPrevented
    },
    markdown.replaceAll('\n', '\r\n'),
  )
  expect(handled).toBe(true)
  expect(await source(page)).toBe(prefix + markdown)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(prefix)
  await page.keyboard.press('Control+Shift+z')
  await page.locator('.qy-table td').first().click()
  await page.keyboard.insertText('甲\r\n乙\n丙|丁')
  expect(await source(page)).toBe(prefix + markdown.replace('初值', '甲 乙 丙\\|丁'))
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(prefix + markdown)
})

test('source undo after cell or row changes never redirects typing into preceding prose', async ({
  page,
}) => {
  const sample = '前言\n\n' + table.replace(emptyRow, '| 甲\\|乙 | 其余内容 |') + '结尾'
  for (const changeRow of [true, false]) {
    await page.evaluate(() => window.tableEditor.configure({ source: false }))
    await jump(page, sample, 0)
    await page.locator('.qy-table td').first().click()
    await page.keyboard.press('End')
    if (changeRow) await page.keyboard.press('Enter')
    else await page.keyboard.type('xyz')
    await page.evaluate(() => window.tableEditor.configure({ source: true }))
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(sample)
    expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(sample.indexOf('乙') + 1)
    await page.keyboard.insertText('！')
    expect(await source(page)).toBe(sample.replace('乙', '乙！'))
  }
})

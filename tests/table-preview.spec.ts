import { expect, test, type Page } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'

declare global {
  interface Window {
    tableEditor: MarkdownEditor
    tableEvents: string[]
  }
}

async function mount(page: Page, text: string) {
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(`<!doctype html>
    <meta charset="utf-8"><link rel="icon" href="data:,">
    <style>
      html,body,#editor{margin:0;height:100%}
      :root{--paper-width:720px;--font-size:17px;--line-height:1.85;--font-body:system-ui;
        --text:#252525;--accent:#c35330;--border:#ddd;--muted:#767676;--bg:#fff}
    </style><div id="editor"></div>`)
  await page.evaluate(async (sample) => {
    const path = '/src/editor/index.ts'
    const mod: typeof import('../src/editor') = await import(path)
    window.tableEvents = []
    window.tableEditor = new mod.MarkdownEditor(document.querySelector('#editor')!, {
      text: sample,
      onLink: (href) => window.tableEvents.push(href),
      resolveImage: (src) => {
        window.tableEvents.push(src)
        return ''
      },
    })
  }, text)
}

const source = (page: Page) => page.evaluate(() => window.tableEditor.text)
const events = (page: Page) => page.evaluate(() => window.tableEvents)

const doc = [
  '# 测试',
  '',
  '| [标题](#测试) | 笔记 |',
  '| :--- | ---: |',
  '| > **[文*档*][Ref]**[^注] | [章节](<资料/新 一章.md> "副标题") |',
  '| [ref][] 与 [REF] | <https://example.org> www.example.org |',
  '',
  '[ref]: https://example.org/first',
  '',
  '[^注]: 注释正文',
].join('\n')

test('table references use the same explicit navigation as ordinary links and footnotes', async ({
  page,
}) => {
  await mount(page, doc)
  const table = page.locator('.qy-table')
  await expect(table.locator('.qy-link')).toHaveText([
    '标题',
    '文档',
    '章节',
    'ref',
    'REF',
    'https://example.org',
    'www.example.org',
  ])
  const link = table.locator('blockquote.qy-quote strong .qy-link')
  await expect(link).toHaveAttribute('title', /https:\/\/example.org\/first/)
  await expect(table.locator('.qy-quote')).toHaveCSS('border-left-width', '3px')
  await expect(table.locator('.qy-note')).toHaveText('注')
  await expect(table.locator('.qy-note')).toHaveAttribute('title', /注释正文/)
  await link.locator('em').click({ modifiers: ['Control'] })
  await table.locator('th .qy-link').click({ modifiers: ['Meta'] })
  await table.getByText('章节', { exact: true }).click({ modifiers: ['Control'] })
  await table.getByText('www.example.org', { exact: true }).click({ modifiers: ['Control'] })
  await expect(table.locator('input')).toHaveCount(0)
  expect(await events(page)).toEqual([
    'https://example.org/first',
    '#测试',
    '资料/新 一章.md',
    'https://www.example.org',
  ])
  await table.locator('.qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(doc.indexOf('[^注]:'))
  expect(await source(page)).toBe(doc)
})

test('editing definitions outside the grid updates aliases, unresolved text and note anchors', async ({
  page,
}) => {
  const sample = [
    '---',
    'title: demo',
    '[ref]: https://front.invalid',
    '---',
    '',
    '| [ref] | [二][other][^a] |',
    '| --- | --- |',
    '| 其他 | 内容 |',
    '',
    '    [ref]: https://code.invalid',
    '',
    '~~~md',
    '[other]: https://fence.invalid',
    '[^a]: 错误',
    '~~~',
    '',
  ].join('\n')
  await mount(page, sample)
  const table = page.locator('.qy-table')
  await expect(table.locator('th')).toHaveText(['[ref]', '[二][other][^a]'])
  const edit = (needle: string, insert: string) =>
    page.evaluate(
      ([needle, insert]) => {
        const e = window.tableEditor
        const from = needle ? e.text.lastIndexOf(needle) : e.text.length
        e.view.dispatch({ changes: { from, to: from + needle.length, insert } })
      },
      [needle, insert],
    )
  await edit('', '\n[ref]: first.md\n\n[other]: second.md\n\n[^a]: 一')
  await expect(table.locator('.qy-link')).toHaveText(['ref', '二'])
  await expect(table.locator('.qy-note')).toHaveAttribute('title', /一/)
  await edit('first.md', 'revised.md')
  await edit('一', '更新')
  await expect(table.locator('.qy-note')).toHaveAttribute('title', /更新/)
  await table
    .locator('.qy-link')
    .first()
    .click({ modifiers: ['Control'] })
  expect(await events(page)).toEqual(['revised.md'])
  await edit('[other]: second.md', '')
  await expect(table.locator('th').last()).toHaveText('[二][other]a')
  await table.locator('.qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(
    (await source(page)).indexOf('[^a]: 更新'),
  )
})

test('cell editing preserves Markdown, pipe escaping, nested marks and source-mode selection', async ({
  page,
}) => {
  const original = '> [**红\\|蓝**][key] 与 `[文字](https://code.invalid)`'
  const sample = '起点\n\n| 甲 | 乙 |\n|---|---|\n| ' + original + ' | ==<u>重点</u>== |\n\n[key]: #起点'
  await mount(page, sample)
  const table = page.locator('.qy-table')
  const field = table.locator('input')
  await expect(table.locator('.qy-link strong')).toHaveText('红|蓝')
  await expect(table.locator('code')).toHaveText('[文字](https://code.invalid)')
  await expect(table.locator('mark u')).toHaveText('重点')
  await table.locator('.qy-link strong').click()
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(original.replace('\\|', '|'))
  expect(await events(page)).toEqual([])
  await field.evaluate((input: HTMLInputElement) => {
    const pos = input.value.indexOf('key')
    input.setSelectionRange(pos, pos + 3)
    window.tableEditor.configure({ source: true })
  })
  expect(await page.evaluate(() => window.tableEditor.selection.text)).toBe('key')
  expect(await source(page)).toBe(sample)
  await page.evaluate(() => {
    window.tableEditor.goTo(0)
    window.tableEditor.configure({ source: false })
  })
  await table.locator('.qy-link').click()
  await field.fill('> [新|文](#起点)')
  await field.press('Tab')
  await expect(table.locator('.qy-quote .qy-link')).toHaveText('新|文')
  expect(await source(page)).toBe(sample.replace(original, '> [新\\|文](#起点)'))
  await field.press('Escape')
  await page.evaluate(() => window.tableEditor.command('undo'))
  expect(await source(page)).toBe(sample)
  await expect(table.locator('.qy-link strong')).toHaveText('红|蓝')
})

test('an Enter-created table keeps focus and edits when its header link is followed', async ({
  page,
}) => {
  const header = '| [表头][ref] | >见脚注[^1] |'
  const sample = header + '\n\n[ref]: #目标\n\n[^1]: 备注'
  await mount(page, sample)
  await page.evaluate((position) => window.tableEditor.goTo(position), header.length)
  await page.keyboard.press('Enter')
  const table = page.locator('.qy-table')
  const field = table.locator('td').first().locator('input')
  await expect(field).toBeFocused()
  await page.keyboard.insertText('> 2026 [正文][ref]')
  const text = await source(page)
  await table.locator('th .qy-link').click({ modifiers: ['Control'] })
  expect(await events(page)).toEqual(['#目标'])
  await expect(field).toBeFocused()
  await field.press('Tab')
  await expect(table.locator('td .qy-link')).toHaveText('正文')
  await expect(table.locator('.qy-quote')).toHaveText(['见脚注1', '2026 正文'])
  await table.locator('th .qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(text.indexOf('[^1]:'))
  expect(await source(page)).toBe(text)
})

test('table preview leaves code, comparisons, escaped markers, images and unsafe targets inert', async ({
  page,
}) => {
  const sample = [
    '| 字面量 | 内容 |',
    '| --- | --- |',
    '| ``[ref] `x` `` | >10 |',
    '| \\> 文字 | >= 5 |',
    '| <img src="x" onerror="throw 1"> | ![图](https://images.invalid/pic.png) |',
    '| [危险](javascript:alert(1)) | [编码](java%73cript%3Aevil) |',
    '| [远端](//example.org/x.md) | [磁盘](file:///tmp/a.md) |',
    '| [未定义][no] | [无](data:text/html,foo) |',
    '',
    '[ref]: https://example.org',
  ].join('\n')
  await mount(page, sample)
  const table = page.locator('.qy-table')
  await expect(table.locator('td')).toHaveCount(12)
  await expect(table.locator('img,script,a,.qy-link,.qy-note,.qy-quote,[onerror]')).toHaveCount(0)
  await expect(table.locator('td').nth(2)).toHaveText('> 文字')
  await expect(table.locator('td').nth(4)).toHaveText('<img src="x" onerror="throw 1">')
  await expect(table.locator('td').nth(10)).toHaveText('[未定义][no]')
  expect(await source(page)).toBe(sample)
  expect(await events(page)).toEqual([])
})

test('table aliases resolve outside the long-manuscript viewport and stay usable in read-only mode', async ({
  page,
}) => {
  const sample =
    doc.slice(0, doc.indexOf('[ref]:')) +
    '段落\n\n'.repeat(3500) +
    '[ref]: https://example.org\n\n[^注]: 尾注'
  await mount(page, sample)
  await page.evaluate(() => window.tableEditor.configure({ readOnly: true }))
  const table = page.locator('.qy-table')
  await table.locator('strong .qy-link').click()
  await expect(table.locator('input')).toHaveCount(0)
  await table.locator('strong .qy-link').click({ modifiers: ['Control'] })
  expect(await events(page)).toEqual(['https://example.org'])
  await table.locator('.qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(sample.indexOf('[^注]:'))
  expect(await source(page)).toBe(sample)
})

test('native IME cancel and commit inside a link keep the rest of the table intact', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'CDP input emulation runs in Chromium')
  await mount(page, doc)
  const cdp = await page.context().newCDPSession(page)
  const preedit = (text: string) =>
    cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  const table = page.locator('.qy-table')
  await table.locator('.qy-quote .qy-link').click()
  const field = table.locator('input')
  await field.evaluate((e: HTMLInputElement) => e.setSelectionRange(5, 9))
  const original = await field.inputValue()
  expect(original.slice(5, 9)).toBe('文*档*')
  await preedit('nihao')
  expect(await source(page)).toBe(doc)
  await preedit('')
  await expect(field).toHaveValue(original)
  await field.evaluate((e: HTMLInputElement) => e.setSelectionRange(5, 9))
  await preedit('nihao')
  await cdp.send('Input.insertText', { text: '你好' })
  await field.press('Tab')
  await expect(table.locator('.qy-quote .qy-link')).toHaveText('你好')
  expect(await source(page)).toBe(doc.replace('文*档*', '你好'))
  await field.press('Escape')
  await page.evaluate(() => window.tableEditor.command('undo'))
  expect(await source(page)).toBe(doc)
})

import { expect, test, type Page } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'
import { compositionDriver } from './editor.ime'
import { ensureFirstPaint } from './paint'

declare global {
  interface Window {
    searchEditor: MarkdownEditor
    requestedImages: string[]
  }
}

const sample = [
  '# 文稿',
  '',
  '| 表头 | 内容 |',
  '| --- | --- |',
  '| 甲🌲 | 前\\|缀 **中心词** 和 [中心词](chapter.md) |',
  '| 乙 | > 引用中心词 ![小图](pic.png) |',
  '',
  '后文 **中心词**',
].join('\n')
const field = (page: Page) => page.locator('.qy-find [name="search"]')
const selected = (page: Page) => page.locator('.qy-table .cm-searchMatch-selected')
const markdown = (page: Page) => page.evaluate(() => window.searchEditor.text)

async function start(page: Page, text = sample) {
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(
    '<!doctype html><html lang="zh-CN"><link rel="stylesheet" href="/src/app.css"><div id="host" style="height:100vh"></div></html>',
  )
  await page.evaluate(async (text) => {
    const mod: typeof import('../src/editor') = await import('/src/editor/index.ts' as string)
    window.requestedImages = []
    window.searchEditor = new mod.MarkdownEditor(document.querySelector('#host')!, {
      text,
      resolveImage: (src) => {
        window.requestedImages.push(src)
        return ''
      },
    })
    window.searchEditor.focus()
  }, text)
  await ensureFirstPaint(page)
}

async function find(page: Page, value: string, replace = false) {
  await page.evaluate((replace) => window.searchEditor.command(replace ? 'replace' : 'find'), replace)
  await field(page).fill(value)
  await field(page).press('Enter')
}

test('find and previous keep rich table previews and select exact source offsets', async ({ page }) => {
  await start(page)
  await find(page, '中心词')
  await expect(selected(page)).toHaveText('中心词')
  await expect(page.locator('td strong .cm-searchMatch-selected')).toBeVisible()
  await expect(field(page)).toBeFocused()
  await expect(page.locator('.qy-find output')).toHaveText('1 / 4')
  await field(page).press('Enter')
  await expect(page.locator('td .qy-link .cm-searchMatch-selected')).toBeVisible()
  expect(await page.evaluate(() => window.searchEditor.selection.from)).toBe(
    sample.indexOf('[中心词]') + 1,
  )
  await field(page).press('F3')
  await expect(page.locator('td .qy-quote .cm-searchMatch-selected')).toBeVisible()
  await field(page).press('Enter')
  await expect(selected(page)).toHaveCount(0)
  await expect(page.locator('.qy-strong')).toHaveText('中心词')
  await field(page).press('Shift+Enter')
  await expect(page.locator('td .qy-quote .cm-searchMatch-selected')).toBeVisible()
  expect(await page.evaluate(() => window.requestedImages)).toEqual(['pic.png'])
  expect(await markdown(page)).toBe(sample)
})

test('a found cell stays editable and undo restores its markup', async ({ page }) => {
  await start(page)
  await find(page, '中心词')
  await field(page).press('Escape')
  await expect(selected(page)).toHaveText('中心词')
  await selected(page).click()
  const input = page.locator('.qy-table textarea')
  await expect(input).toBeFocused()
  expect(
    await input.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart!, el.selectionEnd!),
    ),
  ).toBe('中心词')
  await page.keyboard.insertText('更改')
  expect(await markdown(page)).toBe(sample.replace('中心词', '更改'))
  await expect(input).toBeFocused()
  await input.press('Control+z')
  expect(await markdown(page)).toBe(sample)
})

test('replace next and replace all use Markdown ranges without opening the raw grid', async ({
  page,
}) => {
  await start(page)
  await find(page, '中心词', true)
  const replacement = page.locator('.qy-find [name="replace"]')
  await replacement.fill('变更')
  await replacement.press('Enter')
  await expect(page.locator('td strong')).toHaveText('变更')
  await expect(page.locator('td .qy-link .cm-searchMatch-selected')).toHaveText('中心词')
  await page.locator('.qy-find').getByText('全部替换', { exact: true }).click()
  expect(await markdown(page)).toBe(sample.replaceAll('中心词', '变更'))
  await expect(page.locator('td .qy-link')).toHaveText('变更')
  await expect(selected(page)).toHaveCount(0)
  await page.evaluate(() => window.searchEditor.command('undo'))
  await expect(page.locator('td .qy-link')).toHaveText('中心词')
  expect(await markdown(page)).toBe(sample.replace('中心词', '变更'))
})

test('folder result opens a rendered table in another tab and keeps the exact source selection', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.evaluate(async (text) => {
    const { dispatch } = await import('/tests/devHost.ts' as string)
    const root = await dispatch('starter_folder', { locale: 'zh-CN' })
    await dispatch('save_file', { path: root + '/结果文件.md', text })
  }, sample)
  await page.keyboard.press('Control+Shift+f')
  await page.locator('.folder-search input').fill('中心词')
  await page.locator('.folder-search .option').click()
  await expect(page.locator('.tab.current')).toContainText('结果文件')
  await expect(page.locator('td strong .cm-searchMatch-selected')).toHaveText('中心词')
  await expect(page.locator('.stat-text')).toContainText('选中 3 字')
  await page.keyboard.press('Control+/')
  await expect(page.locator('.qy-table')).toHaveCount(0)
  await expect(page.locator('.cm-line')).toHaveText(sample.split('\n'))
  await page.keyboard.press('Control+/')
  await expect(selected(page)).toHaveText('中心词')
})

test('the exact result in a tall wide table scrolls into view', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 500 })
  const row = (n: number) =>
    '| ' +
    Array.from({ length: 10 }, (_, i) =>
      n === 180 && i === 9 ? '**唯一结果**' : '单元' + n + '-' + i,
    ).join(' | ') +
    ' |'
  const doc = [
    '开头',
    '',
    '' + row(0),
    '|' + ' --- |'.repeat(10),
    ...Array.from({ length: 220 }, (_, n) => row(n + 1)),
    '',
    '结尾',
  ].join('\n')
  await start(page, doc)
  await find(page, '唯一结果')
  await expect(selected(page)).toBeInViewport({ ratio: 0.9 })
  await expect(field(page)).toBeFocused()
  expect(await markdown(page)).toBe(doc)
})

test('typing over an active result cannot damage the rest of a table', async ({ page }) => {
  await start(page)
  await find(page, '中心词')
  await field(page).press('Escape')
  await page.keyboard.insertText('代替')
  await expect.poll(() => markdown(page)).toBe(sample.replace('中心词', '代替'))
  await expect(page.locator('.qy-table textarea')).toBeFocused()
  await page.keyboard.insertText('|')
  expect(await markdown(page)).toBe(sample.replace('中心词', '代替\\|'))
})

test('IME replacement after closing search stays at the matching text', async ({ page }) => {
  await start(page)
  await find(page, '中心词')
  await field(page).press('Escape')
  const ime = await compositionDriver(page)
  await ime.candidate('gai')
  await ime.commit('改')
  await expect.poll(() => markdown(page)).toBe(sample.replace('中心词', '改'))
})

test('find can enter a distant table in a virtualized document', async ({ page }) => {
  const doc = '普通段落内容。\n\n'.repeat(4200) + sample + '\n\n收尾'
  await start(page, doc)
  await find(page, '中心词')
  await expect(page.locator('td strong .cm-searchMatch-selected')).toBeInViewport({ timeout: 10000 })
  expect(await markdown(page)).toBe(doc)
})

test('searching inside non-text widgets preserves the picture, formula and diagram', async ({
  page,
}) => {
  const doc =
    '前文\n\n![山](picture.png)\n\n$$\nabc+42\n$$\n\n~~~mermaid\nflowchart LR\n A-->B\n~~~\n\n完'
  await start(page, doc)
  for (const [term, selector] of [
    ['picture', '.qy-image'],
    ['abc', '.qy-math-block'],
    ['flowchart', '.qy-diagram'],
  ]) {
    await find(page, term)
    await expect(page.locator(selector + '.qy-search-widget')).toHaveCount(1)
    await expect(page.locator('.qy-table textarea')).toHaveCount(0)
  }
  expect(await markdown(page)).toBe(doc)
})

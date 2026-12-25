import { test, expect, type Page } from '@playwright/test'
import { compositionDriver } from './editor.ime'

const repeat = '落日照在湖面，倒影越过远山。Long English words and punctuation. '.repeat(6)
const escaped = '甲\\|乙'
const doc = [
  '# 记录',
  '',
  '| 标记 | 说明 |',
  '| --- | --- |',
  '| A | ' + repeat + '**重点** ' + escaped + ' $x^2$ ![湖](插图/湖上.webp) [链接](#记录) |',
  '| B | > ' + repeat + '$$x$$ |',
  '',
  '结尾',
].join('\n')
async function show(page: Page, text = doc) {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(text)
  await expect(page.locator('.qy-table')).toHaveCount(1)
}
const cell = (page: Page) => page.locator('.qy-table td').nth(1)
const field = (page: Page) => page.locator('.qy-table textarea')
async function wrap(page: Page) {
  const area = field(page)
  await expect(area).toBeFocused()
  await expect
    .poll(() =>
      area.evaluate((el: HTMLTextAreaElement) => {
        const line = parseFloat(getComputedStyle(el).lineHeight)
        return (
          el.clientHeight > line * 2 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          el.scrollHeight <= el.clientHeight + 1 &&
          el.wrap === 'soft'
        )
      }),
    )
    .toBe(true)
}

test('wrapped mixed cell grows, shrinks and reflows, without adding source rows', async ({ page }) => {
  await show(page)
  const item = cell(page)
  await expect(item.locator('img')).toBeVisible()
  await expect(item.locator('.katex')).toBeVisible()
  await item.locator('strong').click()
  await wrap(page)
  const initial = await field(page).inputValue()
  const selected = await field(page).evaluate((el: HTMLTextAreaElement) => [
    el.selectionStart,
    el.selectionEnd,
  ])
  expect(selected[0]).toBe(selected[1])
  expect(selected[0]).toBeGreaterThan(repeat.length)
  const height = () => field(page).evaluate((el) => el.clientHeight)
  const before = await height()
  await page.setViewportSize({ width: 795, height: 800 })
  await expect.poll(height).toBeGreaterThan(before)
  await wrap(page)
  await field(page).fill('缩短')
  await expect.poll(height).toBeLessThan(before)
  await field(page).fill(initial)
  await wrap(page)
  await field(page).press('Tab')
  await expect(item.locator('img')).toBeVisible()
  await expect(item.locator('.katex')).toBeVisible()
  await expect(item.locator('.qy-link')).toHaveText('链接')
  await field(page).press('Escape')
  await page.keyboard.press('Control+/')
  await expect(page.locator('.cm-line')).toHaveText(doc.split('\n'))
})
test('touching math or an image selects only that part after escaped delimiters', async ({ page }) => {
  await show(page)
  const item = cell(page)
  const selected = () =>
    field(page).evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))
  await item.locator('.katex').click()
  await wrap(page)
  expect(await selected()).toBe('x^2')
  await page.keyboard.insertText('x^3')
  await field(page).press('Tab')
  await expect(item.locator('.katex annotation')).toHaveText('x^3')
  await item.locator('img').click()
  expect(await selected()).toBe('![湖](插图/湖上.webp)')
  await field(page).press('Backspace')
  await field(page).press('Escape')
  await expect(item.locator('img')).toHaveCount(0)
  await expect(item.locator('.katex')).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(item.locator('img')).toBeVisible()
})
test('a distant table with long URLs keeps its native editor between keystrokes', async ({ page }) => {
  const link = '[笔记](https://example.org/' + 'record/'.repeat(85) + ')'
  const grid = [
    '| 一 | 二 | 三 |',
    '|---|---|---|',
    ...Array.from({ length: 5 }, (_, i) => '| ' + i + ' | ' + link + ' | ' + repeat + ' |'),
  ].join('\n')
  await show(page, '前言。\n\n'.repeat(26000) + '## 附录\n\n' + grid + '\n\n结尾')
  await page.locator('.qy-table td .qy-link').nth(3).click()
  await wrap(page)
  const area = field(page)
  await area.press('End')
  await page.keyboard.insertText('新')
  await page.waitForTimeout(300)
  await expect(area).toBeFocused()
  await page.keyboard.insertText('稿')
  await expect(area).toHaveValue(/新稿/)
  await area.press('Escape')
})
test('Chinese composition and a multi-line paste retain a single GFM row', async ({ page }) => {
  await show(page)
  const ime = await compositionDriver(page)
  await cell(page).locator('strong').click()
  const area = field(page)
  await area.evaluate((el: HTMLTextAreaElement) => {
    const start = el.value.indexOf('重点')
    el.setSelectionRange(start, start + 2)
  })
  await ime.candidate('zhongwen')
  await ime.commit('中文')
  await wrap(page)
  await expect(area).toHaveValue(/[*]{2}中文[*]{2}/)
  await area.evaluate((el: HTMLTextAreaElement) => {
    el.setRangeText('第一行\r\n第二行|第三列', 0, 0, 'end')
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }))
  })
  await expect(area).toHaveValue(/^第一行 第二行\|第三列/)
  await area.press('Enter')
  await expect(page.locator('td')).toHaveCount(4)
  await expect(cell(page).locator('strong')).toHaveText('中文')
  await expect(cell(page).locator('.katex')).toBeVisible()
  await expect(cell(page).locator('img')).toBeVisible()
  await expect(page.locator('.qy-table td').last().locator('textarea')).toBeFocused()
})

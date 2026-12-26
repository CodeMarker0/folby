import { test, expect, type Page } from '@playwright/test'
import { mount, source } from './table-harness'

const notes = '分析每个阶段的时间分配，把观察结果写成可以重复验证的步骤。'
const table = [
  'Intro',
  '',
  '| 章 | 主题 | 练习 | 目标 |',
  '| --- | :--- | ---: | --- |',
  '| 01 | [编辑体验与交互设计](#editing) | Q01–Q08 | ' + notes + ' |',
  '| 02 | [Composing text and previews](#preview) | Q93–Q100 | ' + notes + ' |',
  '',
  'End',
].join('\n')
const widths = (page: Page) =>
  page
    .locator('.qy-table th')
    .evaluateAll((cells) => cells.map((el) => Math.round(el.getBoundingClientRect().width)))

test('compact identifiers release space to descriptions and travel with their column', async ({
  page,
}) => {
  await mount(page, table)
  const headers = page.locator('.qy-table th')
  await expect(headers).toHaveCount(4)
  const before = await widths(page)
  const styles = () =>
    headers.evaluateAll((cells) => cells.map((cell) => (cell as HTMLElement).style.width))
  const assigned = await styles()
  expect(before[0]).toBeLessThan(90)
  expect(before[2]).toBeGreaterThan(before[0])
  expect(before[3]).toBeGreaterThan(before[1])
  expect(before[1]).toBeGreaterThan(before[2])
  expect(
    await page
      .locator('.qy-table td')
      .nth(6)
      .evaluate((cell) => {
        const range = document.createRange()
        range.selectNodeContents(cell)
        return range.getClientRects().length
      }),
  ).toBe(1)
  await headers.first().hover()
  await page.locator('.qy-column-grip').dragTo(headers.last())
  await expect(headers.last()).toHaveText('章')
  expect(await styles()).toEqual([...assigned.slice(1), assigned[0]])
  // WebKit rounds the outer half of a collapsed border at the table edge.
  const moved = await widths(page)
  for (const [i, width] of [...before.slice(1), before[0]].entries())
    expect(Math.abs(moved[i] - width)).toBeLessThanOrEqual(1)
  await page.keyboard.press('Control+z')
  expect(await widths(page)).toEqual(before)
  expect(await source(page)).toBe(table)
})

test('typing freezes the current grid, blur refits it, undo restores it', async ({ page }) => {
  await mount(page, table)
  const first = page.locator('td').first()
  await expect(first).toBeVisible()
  const before = await widths(page)
  await first.click()
  const input = page.locator('.qy-table textarea')
  await input.fill('一段新文字')
  await input.press('End')
  await page.keyboard.insertText('接着写完这段话，列宽应该保持稳定。')
  expect(await widths(page)).toEqual(before)
  await expect(input).toBeFocused()
  await input.press('Escape')
  await expect.poll(async () => (await widths(page))[0]).toBeGreaterThan(before[0])
  await page.keyboard.press('Control+z')
  await expect.poll(() => widths(page)).toEqual(before)
})

test('hidden destinations, image loading and TeX annotations do not distort widths', async ({
  page,
}) => {
  const outline = (dest: string) =>
    'Intro\n\n| Link | Icon | Value | Notes |\n| --- | --- | --- | --- |\n| [Go](' +
    dest +
    ') | ![asset](x.png) | $x^2$ | ' +
    notes +
    ' |\n\nEnd'
  await mount(page, outline('https://example.org/t'), true)
  await expect(page.locator('td img')).toBeVisible()
  await expect(page.locator('td .katex')).toBeVisible()
  const before = await widths(page)
  expect(before[0]).toBeLessThan(before[1])
  expect(before[2]).toBeLessThan(before[3])
  await page.evaluate(
    (src) => window.tableEditor.setText(src),
    outline('https://example.org/' + 'a'.repeat(760)),
  )
  await expect(page.locator('td img')).toBeVisible()
  expect(await widths(page)).toEqual(before)
  await page.setViewportSize({ width: 360, height: 600 })
  expect(await page.locator('.qy-table-scroll').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  )
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.setViewportSize({ width: 900, height: 700 })
  await expect.poll(() => widths(page)).toEqual(before)
})

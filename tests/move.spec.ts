import { test, expect, type Page, type Locator } from '@playwright/test'
import { mount, source, events } from './table-harness'
import { compositionDriver } from './editor.ime'

const table =
  '| Name | Score | Art |\n| :--- | ---: | :---: |\n| 甲\\|一 | $x^2$ | ![湖](a.png) |\n| 乙 | 2 | 风 |\n| 丙 | 3 | 山 |'
const doc = 'Intro\n\n' + table + '\n\nEnd'
async function point(el: Locator, x = 0.5, y = 0.5) {
  const b = (await el.boundingBox())!
  return { x: b.x + x * b.width, y: b.y + y * b.height }
}
async function drag(page: Page, source: Locator, target: Locator, x = 0.5, y = 0.5) {
  const p = await point(source)
  const q = await point(target, x, y)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(q.x, q.y, { steps: 10 })
}
test('row drag previews, commits once and preserves Undo/Redo', async ({ page }) => {
  await mount(page, doc, true)
  const rows = page.locator('.qy-table tr')
  await rows.nth(1).hover()
  const grip = page.locator('.qy-row-grip')
  await expect(grip).toBeVisible()
  await drag(page, grip, rows.nth(3), 0.45, 0.85)
  await expect(page.locator('.qy-drop-guide')).toBeVisible()
  expect(await source(page)).toBe(doc)
  await page.mouse.up()
  await expect(rows.nth(3).locator('img')).toBeVisible()
  await expect(rows.nth(3).locator('.katex')).toBeVisible()
  expect(await events(page)).toEqual(['a.png'])
  const expected = doc.split('\n')
  expected.splice(6, 0, ...expected.splice(4, 1))
  expect(await source(page)).toBe(expected.join('\n'))
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
  await page.keyboard.press('Control+Shift+z')
  expect(await source(page)).toBe(expected.join('\n'))
})
test('column drag follows alignment and Escape cancels without changing the document', async ({
  page,
}) => {
  await mount(page, doc, true)
  const headers = page.locator('th')
  await headers.nth(2).hover()
  const grip = page.locator('.qy-column-grip')
  await drag(page, grip, headers.first(), 0.15)
  await expect(page.locator('.qy-drop-guide')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await source(page)).toBe(doc)
  await expect(page.locator('.qy-drag-preview')).toHaveCount(0)
  await headers.nth(2).hover()
  await drag(page, grip, headers.first(), 0.15)
  await page.mouse.up()
  await expect(headers).toHaveText(['Art', 'Name', 'Score'])
  await expect(headers.first()).toHaveCSS('text-align', 'center')
  await expect(page.locator('td').first().locator('img')).toBeVisible()
  expect(await events(page)).toEqual(['a.png'])
  expect(await source(page)).toContain('| :---: | :--- | ---: |')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
})

test('a click edits the cell at its new coordinates after consecutive moves', async ({ page }) => {
  await mount(page, doc, true)
  const rows = page.locator('tr')
  const headers = page.locator('th')
  await headers.first().hover()
  await expect(page.locator('.qy-row-grip')).toBeHidden()
  await rows.nth(1).hover()
  await drag(page, page.locator('.qy-row-grip'), rows.nth(3))
  await page.mouse.up()
  await headers.nth(2).hover()
  await drag(page, page.locator('.qy-column-grip'), headers.first())
  await page.mouse.up()
  await rows.nth(3).locator('img').click()
  const editor = rows.nth(3).locator('td').first().locator('textarea')
  await expect(editor).toHaveValue('![湖](a.png)')
  await page.keyboard.insertText('湖光')
  expect(await source(page)).toContain('| 湖光 | 甲\\|一 | $x^2$ |')
})
test('tab replacement during capture and dropping outside leave both documents intact', async ({
  page,
}) => {
  await mount(page, doc, true)
  const rows = page.locator('tr')
  await rows.nth(1).hover()
  await drag(page, page.locator('.qy-row-grip'), rows.last())
  await page.mouse.move(2, 3)
  await page.mouse.up()
  expect(await source(page)).toBe(doc)
  await drag(page, page.locator('td img'), rows.last())
  await expect(page.locator('.qy-drag-preview')).toBeVisible()
  await page.evaluate(() => window.tableEditor.setText('another tab'))
  await page.mouse.up()
  await expect(page.locator('.qy-drag-preview,.qy-drop-guide')).toHaveCount(0)
  expect(await source(page)).toBe('another tab')
})
test('narrow tables scroll while holding the column at the edge with reduced motion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 560 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const headers = '| A | B | C | D | E | F | G | H |'
  await mount(
    page,
    'Start\n\n' + headers + '\n' + headers.replace(/[A-H]/g, '---') + '\n' + headers + '\n\nEnd',
  )
  const scroll = page.locator('.qy-table-scroll')
  await page.locator('th').first().hover()
  await drag(page, page.locator('.qy-column-grip'), scroll, 0.98, 0.55)
  await expect
    .poll(() => scroll.evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1))
    .toBe(true)
  await page.mouse.up()
  await expect(page.locator('th').last()).toHaveText('A')
  expect(await page.locator('table').evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(
    0,
  )
})
test('dragging a picture between two images in a cell does not reupload or duplicate it', async ({
  page,
}) => {
  const pics = '![甲](a.png)![乙](b.png)![丙](c.png)'
  await mount(page, doc.replace('![湖](a.png)', pics), true)
  const images = page.locator('td img')
  await expect(images).toHaveCount(3)
  await drag(page, images.last(), images.first(), 0.86)
  await page.mouse.up()
  expect(await source(page)).toContain('![甲](a.png)![丙](c.png)![乙](b.png)')
  await expect(images).toHaveCount(3)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toContain(pics)
})
test('a pending Chinese candidate cannot be moved by a grip', async ({ page }) => {
  await mount(page, doc, true)
  const cells = page.locator('td')
  await cells.nth(3).click()
  const ime = await compositionDriver(page)
  await ime.candidate('拼音')
  await drag(page, page.locator('.qy-row-grip'), cells.last(), 0.5, 0.8)
  await page.mouse.up()
  await expect(page.locator('textarea')).toBeFocused()
  await expect(page.locator('.qy-drag-preview')).toHaveCount(0)
  expect(await source(page)).toBe(doc)
  await ime.commit('成都')
  expect(await source(page)).toBe(doc.replace('乙', '成都'))
})
test('keyboard reorder keeps the editing cell, selection and history', async ({ page }) => {
  await mount(page, doc)
  const field = page.locator('textarea')
  await page.locator('td').nth(3).click()
  await field.press('Alt+Shift+ArrowUp')
  await expect(page.locator('td').first().locator('textarea')).toHaveValue('乙')
  await field.press('Alt+Shift+ArrowRight')
  await expect(page.locator('td').nth(1).locator('textarea')).toHaveValue('乙')
  await field.press('Control+z')
  await field.press('Control+z')
  expect(await source(page)).toBe(doc)
  await expect(page.locator('td').nth(3).locator('textarea')).toBeFocused()
})

test('pictures move as blocks and keep the original alt, destination and title', async ({ page }) => {
  const md = '![浪](<assets/two words.png> "海边")'
  const before = '甲\n\n' + md + '\n\n乙\n\n丙'
  await mount(page, before, true)
  const img = page.locator('.qy-image img')
  await expect(img).toBeVisible()
  await drag(page, img, page.getByText('丙', { exact: true }), 0.5, 0.8)
  await expect(page.locator('.qy-drop-guide')).toBeVisible()
  await page.mouse.up()
  expect(await source(page)).toBe('甲\n\n乙\n\n丙\n\n' + md)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(before)
  await page.keyboard.press('Control+Shift+z')
  await expect(img).toBeVisible()
  await drag(page, img, page.getByText('甲', { exact: true }), 0.3, 0.15)
  await page.mouse.up()
  expect(await source(page)).toBe(md + '\n\n甲\n\n乙\n\n丙')
})
test('drop across a table, keep the formula, and drag back to a paragraph', async ({ page }) => {
  await mount(page, doc, true)
  const cells = page.locator('.qy-table td')
  const img = page.locator('.qy-image img')
  await expect(img).toBeVisible()
  await drag(page, img, cells.nth(1), 0.85)
  await page.mouse.up()
  expect(await source(page)).toContain('| 甲\\|一 | $x^2$![湖](a.png) |  |')
  await expect(cells.nth(1).locator('.katex')).toBeVisible()
  await expect(cells.nth(1).locator('img')).toBeVisible()
  await drag(page, img, page.getByText('End', { exact: true }), 0.6, 0.85)
  await page.mouse.up()
  expect(await source(page)).toBe(doc.replace('![湖](a.png)', '') + '\n\n![湖](a.png)')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
})
test('drops into a padded cell escape pipes without creating extra columns', async ({ page }) => {
  const input = 'Start\n\n![a|b](test.png)\n\n| A | B |\n| --- | --- |\n| z |\n\nAfter'
  await mount(page, input, true)
  const cells = page.locator('td')
  const img = page.locator('.qy-image img')
  await expect(img).toBeVisible()
  await drag(page, img, cells.last())
  await page.mouse.up()
  expect(await source(page)).toBe(
    'Start\n\n| A | B |\n| --- | --- |\n| z | ![a\\|b](test.png) |\n\nAfter',
  )
  await expect(cells).toHaveCount(2)
  await expect(cells.last().locator('img')).toHaveAttribute('alt', 'a|b')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(input)
})
test('reference pictures move within prose and click still exposes the exact source', async ({
  page,
}) => {
  const before = 'A ![sun][photo] here\n\nHello world\n\n[photo]: /x.jpg'
  await mount(page, before, true)
  const img = page.locator('.qy-image img')
  await expect(img).toBeVisible()
  const end = await page.evaluate(
    () => window.tableEditor.view.coordsAtPos(window.tableEditor.text.indexOf('world'))!.left,
  )
  const p = await point(img)
  const q = await point(page.getByText('Hello world', { exact: true }))
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(end, q.y, { steps: 8 })
  await page.mouse.up()
  expect(await source(page)).toBe('A  here\n\nHello ![sun][photo]world\n\n[photo]: /x.jpg')
  await img.click()
  await expect(page.locator('.cm-content')).toContainText('![sun][photo]')
})
test('read-only preview has no grips and cannot move pictures', async ({ page }) => {
  await mount(page, doc, true)
  await page.evaluate(() => window.tableEditor.configure({ readOnly: true }))
  await expect(page.locator('.qy-table-grip')).toHaveCount(0)
  await drag(page, page.locator('.qy-image img'), page.locator('td').last())
  await page.mouse.up()
  expect(await source(page)).toBe(doc)
})

test('a lone data row is fixed and an active drag cannot cross into source mode', async ({ page }) => {
  const short = doc.replace('| 乙 | 2 | 风 |\n| 丙 | 3 | 山 |', '')
  await mount(page, short, true)
  await page.locator('td').first().hover()
  await expect(page.locator('.qy-row-grip')).toHaveCount(0)
  await drag(page, page.locator('.qy-column-grip'), page.locator('th').last())
  await page.evaluate(() => window.tableEditor.configure({ source: true }))
  await page.mouse.up()
  await expect(page.locator('.qy-drag-preview,.qy-drop-guide,.qy-table-grip')).toHaveCount(0)
  expect(await source(page)).toBe(short)
})

test('a standalone image dropped on a blank line stays a separate paragraph', async ({ page }) => {
  const image = '![湖](lake.jpg)'
  const md = 'Title\n\nIntro\n\nEnd\n\n' + image
  await mount(page, md, true)
  const img = page.locator('.qy-image img')
  await expect(img).toBeVisible()
  await drag(page, img, page.locator('.cm-line').nth(3))
  await page.mouse.up()
  expect(await source(page)).toBe('Title\n\nIntro\n\n' + image + '\n\nEnd')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(md)
})
test('tall tables autoscroll, Escape leaves the first row untouched', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 470 })
  const rows = Array.from({ length: 130 }, (_, i) => '| 站点 ' + i + ' | ' + i + ' |')
  const md = 'Start\n\n| 名称 | 序号 |\n| --- | ---: |\n' + rows.join('\n') + '\n\nEnd'
  await mount(page, md)
  const scroll = page.locator('.cm-scroller')
  await page.locator('tr').nth(1).hover()
  await drag(page, page.locator('.qy-row-grip'), scroll, 0.4, 0.99)
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(160)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('.qy-drop-guide')).toHaveCount(0)
  expect(await source(page)).toBe(md)
})

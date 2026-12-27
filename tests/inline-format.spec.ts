import { test, expect, type Page } from '@playwright/test'
import { compositionDriver } from './editor.ime'

const marks = ['bold', 'italic', 'strike', 'highlight'] as const

async function toggle(page: Page, mark: string, enabled: boolean) {
  const button = page.locator('.fmt-' + mark)
  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', String(enabled))
}
async function blank(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('settings', JSON.stringify({ initialized: true, language: 'zh-CN' }))
  })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
}

test('empty toolbar toggles are independent and do not create Markdown, undo steps, or drafts', async ({
  page,
}) => {
  await blank(page)
  const active = page.locator('#toolbar .active')
  const tab = page.locator('.tab.current')
  for (const order of [marks, [...marks].reverse(), ['strike', 'bold', 'highlight', 'italic']]) {
    for (const mark of marks) await toggle(page, mark, true)
    await expect(active).toHaveCount(4)
    for (const mark of order) await toggle(page, mark, false)
    await expect(active).toHaveCount(0)
    await expect(page.locator('.cm-placeholder')).toBeVisible()
    await expect(page.locator('.fmt-undo')).toBeDisabled()
    await expect(tab.locator('.dirty')).toHaveCount(0)
  }
  await toggle(page, 'bold', true)
  await page.keyboard.press('Control+w')
  await expect(page.locator('#empty-workspace')).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.keyboard.press('Control+n')
  await expect(active).toHaveCount(0)
  await page.keyboard.insertText('正文')
  await expect(page.locator('.cm-content')).toHaveText('正文')
})

test('toggling styles off at the end keeps the preceding text formatted', async ({ page }) => {
  await blank(page)
  for (const mark of marks) await toggle(page, mark, true)
  await page.keyboard.type('Hi')
  await page.keyboard.insertText('中文')
  for (const mark of [...marks].reverse()) await toggle(page, mark, false)
  await page.keyboard.insertText('普通')
  await page.keyboard.press('Control+/')
  await expect(page.locator('.cm-content')).toHaveText('==~~***Hi中文***~~==普通')
  await page.keyboard.press('Control+/')
  for (const selector of ['.qy-strong', '.qy-em', '.qy-strike', '.qy-highlight'])
    await expect(page.locator(selector).first()).toHaveText('Hi中文')
})

test('shortcuts and buttons share the same typing styles, with Escape and per-document state', async ({
  page,
}) => {
  await blank(page)
  await page.keyboard.press('Control+b')
  await toggle(page, 'italic', true)
  await page.keyboard.press('Control+n')
  await expect(page.locator('#toolbar .active')).toHaveCount(0)
  await page.keyboard.press('Control+Tab')
  await expect(page.locator('#toolbar .active')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(page.locator('#toolbar .active')).toHaveCount(0)
  await page.keyboard.press('Control+i')
  await toggle(page, 'italic', false)
  await page.keyboard.press('Control+b')
  await page.keyboard.insertText('春天')
  await page.keyboard.press('Control+b')
  await expect(page.locator('.fmt-bold')).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.insertText('来了')
  await page.keyboard.press('Control+/')
  await expect(page.locator('.cm-content')).toHaveText('**春天**来了')
})

test('backspacing all text in a freshly formatted run leaves a clean blank and undo restores it', async ({
  page,
}) => {
  await blank(page)
  for (const mark of marks) await toggle(page, mark, true)
  await page.keyboard.type('ab')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(page.locator('.cm-placeholder')).toBeVisible()
  await expect(page.locator('#toolbar .active')).toHaveCount(0)
  await expect(page.locator('.tab.current .dirty')).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+/')
  await expect(page.locator('.cm-content')).toHaveText('==~~***a***~~==')
})

test('empty cells keep typing styles local and only wrap committed input', async ({ page }) => {
  await blank(page)
  const table = '| 甲 | 乙 |\n| --- | --- |\n|   | 二 |\n\n'
  await page.keyboard.insertText(table)
  await page.locator('td').first().click()
  const cell = page.locator('td textarea')
  await expect(cell).toBeFocused()
  for (const mark of marks) await toggle(page, mark, true)
  await expect(cell).toHaveValue('')
  await toggle(page, 'highlight', false)
  await toggle(page, 'strike', false)
  const ime = await compositionDriver(page)
  await ime.candidate('pin')
  await expect(cell).toHaveValue('pin')
  await ime.commit('拼音')
  await expect(cell).toHaveValue('***拼音***')
  await toggle(page, 'italic', false)
  await toggle(page, 'bold', false)
  await page.keyboard.insertText('完成')
  await expect(cell).toHaveValue('***拼音***完成')
  await toggle(page, 'highlight', true)
  await page.keyboard.press('Tab')
  await expect(page.locator('#toolbar .active:not(.fmt-table)')).toHaveCount(0)
  await expect(cell).toHaveValue('二')
  await page.keyboard.press('Escape')
  await expect(page.locator('td strong')).toHaveText('拼音')
})

test('an empty table cell can toggle or erase styles without leaving delimiters', async ({ page }) => {
  await blank(page)
  await page.keyboard.insertText('| 甲 | 乙 |\n| --- | --- |\n|   | 二 |\n\n')
  await page.locator('td').first().click()
  const cell = page.locator('td textarea')
  for (const mark of marks) await toggle(page, mark, true)
  for (const mark of marks) await toggle(page, mark, false)
  await expect(cell).toHaveValue('')
  await page.keyboard.press('Control+b')
  await page.keyboard.type('ab')
  await expect(cell).toHaveValue('**ab**')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(cell).toHaveValue('')
  await page.keyboard.press('Tab')
  await expect(cell).toHaveValue('二')
})

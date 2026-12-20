import { test, expect } from '@playwright/test'

test('startup accepts the first keyboard action without a click', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('.cm-content')).toBeFocused()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('首段输入🌲')
  await expect(page.locator('.cm-content')).toContainText('首段输入🌲')
  await expect(page.locator('#state')).toHaveText('未保存')
  await page.keyboard.press('Control+z')
  await expect(page.locator('#state')).toHaveText('已保存')
})

test('the command palette can take focus directly after startup', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+Shift+p')
  await expect(page.locator('.palette input')).toBeFocused()
  await page.keyboard.insertText('历史')
  await expect(page.locator('.palette input')).toHaveValue('历史')
})

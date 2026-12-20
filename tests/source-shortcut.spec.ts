import { expect, test } from '@playwright/test'

test('Ctrl+/ toggles source without typing a slash or losing the selection or undo stack', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  const source = page.getByRole('button', { name: '源码模式', exact: true })
  await expect(source).toHaveAttribute('data-hint', /Ctrl \+ \/$/)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('a title')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+Slash')
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.cm-content')).toHaveText('a title')
  await page.keyboard.press('Control+b')
  await expect(page.locator('.cm-content')).toHaveText('**a title**')
  await page.keyboard.press('Control+Slash')
  await expect(source).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+e')
  await expect(page.locator('.qy-source .cm-content')).toHaveText('a title')
  await page.keyboard.press('Control+Slash')
  await expect(source).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Control+Shift+p')
  await page.locator('.palette input').fill('切换源码模式')
  await expect(page.locator('.palette .option kbd')).toHaveText('Ctrl /')
  await page.keyboard.press('Escape')
})

test('source shortcut ignores preedit, repeat and modified slash while a bare slash opens the block menu', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  const content = page.locator('.cm-content')
  const source = page.getByRole('button', { name: '源码模式', exact: true })
  for (const options of [{ isComposing: true }, { repeat: true }, { altKey: true }]) {
    await content.dispatchEvent('keydown', { key: '/', code: 'Slash', ctrlKey: true, ...options })
    await expect(source).toHaveAttribute('aria-pressed', 'false')
  }
  await page.keyboard.press('Slash')
  await expect(page.locator('.slash')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+,')
  await expect(page.locator('dialog[open]')).toBeVisible()
  await page.keyboard.press('Control+Slash')
  await page.keyboard.press('Escape')
  await expect(source).toHaveAttribute('aria-pressed', 'false')
})

test('macOS shows and accepts Command+/ for source mode', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  const source = page.getByRole('button', { name: '源码模式', exact: true })
  await expect(source).toHaveAttribute('data-hint', /⌘\/$/)
  await page.keyboard.press('Meta+Slash')
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Meta+Slash')
  await expect(source).toHaveAttribute('aria-pressed', 'false')
})

import { test, expect } from '@playwright/test'

test('macOS chrome, menu hints and alternative replacement shortcut', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('#window')).toBeHidden()
  await expect(page.locator('.quick kbd')).toHaveText('⌥⌘P')
  await page.getByRole('button', { name: '更多操作' }).click()
  await expect(page.locator('.option').filter({ hasText: '查找与替换' })).toContainText('⌥⌘F')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Alt+f')
  await expect(page.locator('.qy-find [name=replace]')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Alt+p')
  await expect(page.locator('dialog.palette')).toBeVisible()
})
test('composition confirmation cannot accept a palette item or rename a document prematurely', async ({
  page,
  browserName,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+p')
  const field = page.locator('.palette input')
  await expect(field).toBeFocused()
  const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null
  if (session) {
    await session.send('Input.imeSetComposition', { text: 'yufa', selectionStart: 4, selectionEnd: 4 })
  } else {
    // WebKit has no CDP IME API. Exercise the DOM event contract of the
    // palette and verify that it never acts on the confirmation key.
    await field.dispatchEvent('compositionstart', { data: '' })
    await field.fill('yufa')
    await field.dispatchEvent('compositionupdate', { data: 'yufa' })
  }
  await field.evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })),
  )
  if (session) {
    await session.send('Input.insertText', { text: '语法' })
  } else {
    await field.fill('语法')
    await field.dispatchEvent('compositionend', { data: '语法' })
  }
  await field.evaluate((el) => {
    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    Object.defineProperty(e, 'keyCode', { value: 229 })
    el.dispatchEvent(e)
  })
  await expect(field).toHaveValue('语法')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab.current')).toContainText('语法速查')
  await page.locator('.tab.current').dblclick()
  const name = page.locator('dialog.confirm input')
  await expect(name).toBeVisible()
  await name.evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })),
  )
  await expect(name).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.tab.current')).toContainText('语法速查')
})

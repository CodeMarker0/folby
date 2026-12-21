import { test, expect, type Page } from '@playwright/test'
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
})

test('settings are keyboard navigable, persist after reload and can reset typography', async ({
  page,
}) => {
  await page.keyboard.press('Control+,')
  await click(page, '松青')
  await click(page, '暖纸')
  const theme = page.getByRole('tab', { name: '外观' })
  await theme.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('tab', { name: '排版' })).toBeFocused()
  await click(page, '增大字号')
  await page.getByRole('combobox', { name: '字间距' }).selectOption('0.05')
  await expect(page.locator('.type-preview')).toHaveCSS('font-size', '18px')
  await expect(page.locator('.type-preview')).toHaveCSS('letter-spacing', '0.9px')
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('settings') || '{}').letterSpace === 0.05,
  )
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'green')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper')
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '排版' }).click()
  await click(page, '恢复默认排版')
  await expect(page.locator('.type-preview')).toHaveCSS('font-size', '17px')
  await expect(page.getByRole('combobox', { name: '字间距' })).toHaveValue('0')
})
test('narrow display keeps save and discard separated and app menu reachable', async ({ page }) => {
  await page.setViewportSize({ width: 660, height: 460 })
  await click(page, '更多操作')
  await expect(page.getByRole('menuitem', { name: '关于 Folby' })).toBeInViewport({ ratio: 0.95 })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('不能丢掉的文件')
  await page.keyboard.press('Control+w')
  const yes = page.locator('dialog .primary')
  const discard = page.locator('dialog .discard')
  const b = await yes.boundingBox(),
    d = await discard.boundingBox()
  expect(b!.x - d!.x - d!.width).toBeGreaterThan(64)
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-content')).toHaveText('不能丢掉的文件')
})
test('open sidebar also leaves focus mode', async ({ page }) => {
  await page.keyboard.press('F8')
  await click(page, '显示侧边栏')
  await expect(page.locator('#sidebar')).toBeVisible()
  await expect(page.locator('html')).not.toHaveClass(/\bfocused\b/)
})

import { test, expect } from '@playwright/test'
test('cancel a slow export while editing and prevent a later save dialog', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('.qy-image img')).toBeVisible()
  await page.evaluate(async () => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate(
      'read_image',
      () =>
        new Promise((resolve) => {
          document.addEventListener('release-export', () => resolve(''), { once: true })
        }),
    )
    simulate('publish_html', () => {
      document.body.dataset.wrote = 'true'
      return 'out.html'
    })
  })
  await page.locator('.export').click()
  await page.getByRole('menuitem', { name: '导出 HTML' }).click()
  await expect(page.locator('.task-progress')).toBeVisible()
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('继续编辑。')
  await page.getByRole('button', { name: '取消导出' }).click()
  await page.evaluate(() => document.dispatchEvent(new Event('release-export')))
  await expect(page.locator('.task-progress')).toHaveCount(0)
  await expect(page.locator('.toast')).toHaveText('已取消导出')
  await expect(page.locator('.cm-content')).toContainText('继续编辑。')
  await expect(page.locator('body')).not.toHaveAttribute('data-wrote', 'true')
})

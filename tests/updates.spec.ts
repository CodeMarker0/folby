import { expect, test } from '@playwright/test'

test('update preference survives restart and a manual check does not enable it', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '存储' }).click()
  const enabled = page.getByRole('checkbox', { name: '自动更新' })
  await expect(enabled).toBeChecked()
  await enabled.uncheck()
  await page.getByRole('button', { name: '检查更新' }).click()
  await expect(page.getByText('已是最新版本。')).toBeVisible()
  await expect(enabled).not.toBeChecked()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('settings') || '{}').autoUpdate === false,
  )
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '存储' }).click()
  await expect(enabled).not.toBeChecked()
})

test('offline errors can be retried, downloads stay pending without replacing editor content', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let checks = 0
    Object.assign(window, {
      testImageHandlers: new Map([
        [
          'check_update',
          ({ download }: { download: boolean }) => {
            if (!checks++) throw Error('offline')
            return { state: download ? 'ready' : 'available', version: '2.0.0' }
          },
        ],
      ]),
    })
  })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('未保存的内容')
  await page.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '关于栖页' }).click()
  await page.getByRole('button', { name: '检查更新' }).click()
  await page.getByRole('button', { name: '重试' }).click()
  await page.getByRole('button', { name: '下载更新' }).click()
  await expect(page.getByText('已验证 2.0.0，将在正常退出后安装。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-content')).toContainText('未保存的内容')
})

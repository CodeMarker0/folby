import { expect, test } from '@playwright/test'

test('update preference survives restart and a manual check does not enable it', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '存储' }).click()
  const enabled = page.getByRole('checkbox', { name: '自动更新' })
  await expect(enabled).toBeChecked()
  const row = page.locator('.setting-row').filter({ has: enabled })
  await expect(row.locator('small')).toHaveCount(0)
  await expect(row).toHaveCSS('border-bottom-width', '0px')
  await expect(page.locator('.update-panel')).toHaveCSS('border-top-width', '0px')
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
      testImageHandlers: new Map<string, (args: { download: boolean; version: string }) => unknown>([
        [
          'check_update',
          ({ download }: { download: boolean }) => {
            if (!checks++) throw Error('offline')
            return { state: download ? 'ready' : 'available', version: '2.0.0' }
          },
        ],
        ['install_pending_update', ({ version }) => localStorage.setItem('installed', version)],
      ]),
    })
  })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('未保存的内容')
  await page.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '关于 Folby' }).click()
  await page.getByRole('button', { name: '检查更新' }).click()
  await page.getByRole('button', { name: '重试' }).click()
  await page.getByRole('button', { name: '下载更新' }).click()
  await expect(page.getByText('已下载 2.0.0')).toBeVisible()
  await expect(page.getByRole('button', { name: '安装更新' })).toBeEnabled()
  await page.getByRole('button', { name: '安装更新' }).dispatchEvent('click', { detail: 2 })
  await expect(page.getByRole('dialog', { name: '关于 Folby' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('installed'))).toBeNull()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-content')).toContainText('未保存的内容')
  await expect(page.locator('.app-menu')).toHaveClass(/update-ready/)
  await page.locator('.app-menu').click()
  await page.getByRole('menuitem', { name: '安装更新' }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  // The dialog's close event releases the editor after the button click returns.
  await expect(page.locator('#workspace')).toHaveJSProperty('inert', false)
  expect(await page.evaluate(() => localStorage.getItem('installed'))).toBeNull()
  await expect(page.locator('.cm-content')).toContainText('未保存的内容')
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '存储' }).click()
  await page.getByRole('button', { name: '安装更新' }).click()
  expect(await page.evaluate(() => localStorage.getItem('installed'))).toBeNull()
  await page.getByRole('button', { name: '不保存', exact: true }).click()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('installed'))).toBe('2.0.0')
  await expect(page.locator('.app-menu')).not.toHaveClass(/update-ready/)
})

test('a failed installer leaves the active tab editable and the update retryable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      testImageHandlers: new Map<string, () => unknown>([
        ['check_update', () => ({ state: 'ready', version: '2.0.0' })],
        [
          'install_pending_update',
          () => {
            throw Error('launch failed')
          },
        ],
      ]),
    })
  })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('还在编辑')
  await page.locator('.app-menu').click()
  await page.getByRole('menuitem', { name: '关于 Folby' }).click()
  await page.getByRole('button', { name: '检查更新' }).click()
  await page.getByRole('button', { name: '安装更新' }).click()
  await page.getByRole('button', { name: '不保存', exact: true }).click()
  await expect(page.locator('.toast')).toContainText('更新未完成')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('，接着写')
  await expect(page.locator('.cm-content')).toContainText('还在编辑，接着写')
  await expect(page.locator('.tab')).toHaveCount(2)
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '存储' }).click()
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('button', { name: '安装更新' })).toBeEnabled()
})

test('a portable copy only offers the public release link', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      testImageHandlers: new Map<string, (arg: { href: string }) => unknown>([
        ['check_update', () => ({ state: 'manual', version: '2.0.0' })],
        ['browse', ({ href }) => localStorage.setItem('downloadUrl', href)],
        ['install_pending_update', () => localStorage.setItem('installed', 'no')],
      ]),
    })
  })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '存储' }).click()
  await page.getByRole('button', { name: '检查更新' }).click()
  await page.getByRole('button', { name: '查看下载' }).click()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('downloadUrl')))
    .toBe('https://github.com/CodeMarker0/folby/releases/latest')
  await expect(page.getByRole('button', { name: '安装更新' })).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('installed'))).toBeNull()
})

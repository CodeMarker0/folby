// Test the unpacked Store payload with a disposable WebView2 and data directory.
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'

if (!process.argv[2]) throw Error('Pass a directory unpacked by MakeAppx')
const { exe, launch, button, invoke, results, waitUntilExit } = await import('./desktop-test.mjs')
assert((await readFile(exe)).includes('studio.folby.writer.store'))
const { page, browser, child } = await launch()
try {
  await page.waitForFunction(() => document.querySelector('.qy-image img')?.naturalWidth > 0)
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '存储' }).click()
  await expect(page.getByText('Microsoft Store', { exact: true })).toBeVisible()
  await expect(page.locator('.update-switch,.update-panel')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.locator('.app-menu').click()
  await page.getByRole('menuitem', { name: '关于 Folby' }).click()
  const about = page.locator('dialog.about')
  await expect(about).toContainText('Microsoft Store')
  await expect(about).toContainText(JSON.parse(await readFile('package.json', 'utf8')).version)
  await expect(about.locator('.update-panel')).toHaveCount(0)
  await page.keyboard.press('Escape')
  assert.deepEqual(await invoke(page, 'check_update', { download: true }), { state: 'current' })
  assert.equal(await invoke(page, 'restore_pending_update'), null)
  await assert.rejects(invoke(page, 'install_pending_update', { version: '0.0.0' }), /unavailable/)
  await page.keyboard.press('Control+Slash')
  await expect(page.locator('.qy-source')).toBeVisible()
  await page.keyboard.press('Control+Slash')
  await expect(page.locator('.qy-live')).toBeVisible()
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  assert.deepEqual(results.errors, [])
  console.log('Store version, starter document, mode switching and update isolation passed')
} finally {
  if (child.exitCode === null) child.kill()
  await browser.close().catch(() => {})
}

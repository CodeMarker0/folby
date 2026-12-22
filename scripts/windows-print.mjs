// Run with the isolated bin directory from windows-qa.ps1.
import { writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { strict as assert } from 'node:assert'
import { expect } from '@playwright/test'

if (!process.argv[2]) throw Error('Expected an isolated QA build')
const { home, exe, launch, button, waitUntilExit } = await import('./desktop-test.mjs')
assert((await readFile(exe)).includes('studio.folby.writer.qa'))
const path = join(home, 'Printer dialog.md')
const source = '# Folby print test\n\n| A | B |\n|---|---|\n| First | Test |\n'
await writeFile(path, source)
const { page, child, browser } = await launch(path)
try {
  await page.keyboard.press('Control+q')
  await expect(page.locator('dialog.palette input')).toBeFocused()
  await page.keyboard.press('Escape')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('Unsaved test')
  const article = page.waitForEvent('frameattached', { timeout: 8000 })
  await page.keyboard.press('Control+p')
  await article
  const { stdout } = await promisify(execFile)(
    'pwsh.exe',
    ['-NoProfile', '-File', resolve('scripts/test-print-dialog.ps1'), '-AppProcess', String(child.pid)],
    { timeout: 24000, windowsHide: true },
  )
  console.log(stdout.trim())
  await expect(page.locator('.cm-content')).toContainText('Unsaved test')
  await expect(page).toHaveTitle(/Printer dialog.md/)
  await button(page, '关闭窗口').click()
  await button(page, '不保存').click()
  await waitUntilExit(child)
  assert.equal(await readFile(path, 'utf8'), source)
  console.log('Print cancellation preserved the original file and unsaved text.')
} finally {
  if (child.exitCode === null) child.kill()
  await browser.close().catch(() => {})
}

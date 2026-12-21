// Use the isolated bin directory from windows-qa.ps1.
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'

if (!process.argv[2]) throw Error('Expected the isolated bin directory from windows-qa.ps1')
const { home, results, record, launch, waitUntilExit, button } = await import('./desktop-test.mjs')
const data = join(home, 'FolbyData')
await mkdir(data, { recursive: true })
const languages = JSON.parse(await readFile('src-tauri/languages.json', 'utf8'))
for (const [tag, { folder }] of Object.entries(languages)) {
  const dict = JSON.parse(await readFile('src-tauri/locales/' + tag + '.json', 'utf8'))
  await writeFile(join(data, 'settings.json'), JSON.stringify({ language: tag, autoUpdate: false }))
  const { page, child, browser } = await launch()
  try {
    await expect(page.locator('html')).toHaveAttribute('lang', tag)
    await expect(page.locator('.tab.current')).toHaveText(dict['湖上清晨.md'].slice(0, -3))
    await expect(page.locator('.qy-image img[src]').first()).toBeVisible()
    await expect(page.locator('.fmt-bold')).toHaveAccessibleName(dict['加粗'])
    await page.keyboard.press('F1')
    await expect(page.locator('.tab.current')).toHaveText(dict['写作指南.md'].slice(0, -3))
    for (const filename of [dict['湖上清晨.md'], dict['写作指南.md']]) {
      assert.deepEqual(
        await readFile(join(data, folder, filename)),
        await readFile(join('src-tauri', 'notebooks', tag, filename)),
      )
    }
    await page.keyboard.press('Control+End')
    const diagram = page.locator('.qy-diagram').first()
    await diagram.scrollIntoViewIfNeeded()
    await expect(diagram).toHaveAttribute('data-status', 'ready', { timeout: 15000 })
    await button(page, dict['关闭窗口']).click()
    await waitUntilExit(child)
    assert.deepEqual(results.errors, [])
    record(tag + ' · ' + folder + ' · editor, local image, F1, Mermaid and exit passed')
  } finally {
    if (child.exitCode === null) child.kill()
    await browser.close().catch(() => {})
  }
}

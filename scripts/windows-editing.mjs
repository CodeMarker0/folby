// Exercise the desktop key map, real file round trips and editing widgets
// together. Use a separate test build if the installed editor is open.
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { expect } from '@playwright/test'
import { home, results, record, launch, waitUntilExit, button } from './desktop-test.mjs'

const path = join(home, '表格 与引用.md')
const prefix = '# 春日手记\n\n## 路线\n\n正文内容\n\n[ref]: #路线\n\n[^1]: 路线图说明\n\n'
const markdown = (source) => Buffer.from('\uFEFF' + source.replaceAll('\n', '\r\n'))
await writeFile(path, markdown(prefix))
let running
try {
  running = await launch(path)
  let { page, child } = running
  await expect(page.locator('.tab.current')).toContainText('表格 与引用.md')
  await page.keyboard.press('Control+End')
  await page.keyboard.type('| a | b |')
  await page.keyboard.press('Enter')
  const active = page.locator('.qy-table td input')
  await expect(active).toBeFocused()
  await expect(page.locator('.qy-table th')).toHaveText(['a', 'b'])
  await page.keyboard.press('Control+z')
  await expect(page.locator('.qy-table')).toHaveCount(0)
  await expect(page.locator('.cm-content')).toContainText('| a | b |')
  await page.keyboard.press('Control+Shift+z')
  await expect(active).toBeFocused()
  record('Enter converts a typed header and places the caret in the first data cell after redo')
  await page.keyboard.insertText('> **春天**')
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('[行程][ref] [^1]')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-content')).toBeFocused()
  await page.keyboard.insertText('另起一段。')
  const checkPreview = async () => {
    await expect(page.locator('.qy-table td')).toHaveCount(2)
    await expect(page.locator('.cm-line').filter({ hasText: '另起一段。' })).toBeVisible()
    await expect(page.locator('.qy-table blockquote strong')).toHaveText('春天')
    await expect(page.locator('.qy-table .qy-link')).toHaveText('行程')
    await expect(page.locator('.qy-table .qy-note')).toHaveAttribute('title', /路线图说明/)
  }
  await checkPreview()
  await page.screenshot({ path: join(home, 'live.png') })
  await page.keyboard.press('Control+Slash')
  const source = page.locator('.qy-source')
  await expect(source.locator('.cm-line.qy-h1')).toHaveText('# 春日手记')
  await expect(source.locator('.cm-line.qy-h2')).toHaveText('## 路线')
  const heights = await source
    .locator('.cm-line')
    .evaluateAll((lines) =>
      ['# 春日手记', '## 路线', '正文内容'].map(
        (text) => lines.find((line) => line.textContent === text)?.getBoundingClientRect().height,
      ),
    )
  assert(heights[0] > heights[1] && heights[1] > heights[2], String(heights))
  results.heights = heights
  await expect(source.locator('.cm-content')).toContainText('| > **春天** | [行程][ref] [^1] |')
  await page.screenshot({ path: join(home, 'source.png') })
  await page.keyboard.press('Control+e')
  await checkPreview()
  record(
    'Source shortcut, header metrics, quotation, linked reference and footnote survive a mode switch',
  )
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  const expected = markdown(
    prefix + '| a | b |\n| --- | --- |\n| > **春天** | [行程][ref] [^1] |\n\n另起一段。',
  )
  assert.deepEqual(await readFile(path), expected)
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  running = await launch(path)
  ;({ page, child } = running)
  await checkPreview()
  await expect(page.locator('#state')).toHaveText('已保存')
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  assert.deepEqual(await readFile(path), expected)
  record('BOM and CRLF bytes match after closing and reopening from a Unicode file path')
  assert.deepEqual(results.errors, [])
  results.passed = true
} catch (e) {
  await running?.page.screenshot({ path: join(home, 'failure.png'), timeout: 2500 }).catch(() => {})
  throw e
} finally {
  if (running?.child.exitCode === null) running.child.kill()
  await writeFile(join(home, 'editing.json'), JSON.stringify(results, null, 2))
}

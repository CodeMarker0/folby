// All files belong to this disposable portable copy. This driver intentionally
// moves through three UI languages without relaunching or saving on switch.
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'
import {
  home,
  documentPath,
  results,
  record,
  launch,
  waitUntilExit,
  button,
  invoke,
} from './desktop-test.mjs'

let running
try {
  running = await launch()
  let { page, child } = running
  await expect(page.locator('.qy-image img')).toBeVisible()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('第一笔')
  await expect(page.locator('.cm-content')).toContainText('第一笔')
  await page.keyboard.press('Control+z')
  await expect(page.locator('#state')).toHaveText('已保存')
  record('First key accepted after launch without clicking the editor')
  const change = async (from, to) => {
    await page.keyboard.press('Control+,')
    await page.getByRole('combobox', { name: from }).selectOption(to)
    await expect(page.locator('html')).toHaveAttribute('lang', to)
    await page.keyboard.press('Escape')
  }
  await change('界面语言', 'en')
  await expect(page.locator('#new button:not(.overview)')).toHaveAccessibleName('New document')
  await page.keyboard.press('F1')
  await expect(page.locator('.tab.current')).toContainText('Writing Guide.md')
  await page.keyboard.press('Control+End')
  await expect(page.locator('.qy-diagram[data-status=ready]')).toHaveCount(1, { timeout: 15000 })
  await page.keyboard.press('Control+w')
  await expect(page.locator('.tab.current')).toContainText('湖上清晨.md')
  await page.keyboard.press('Control+e')
  async function replace(text) {
    await page.locator('.cm-content').focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(text)
  }
  const previous = '# 雾散时\n\n一朵云停在山腰。\n\nNine minutes later.\n\n湖面一片白。'
  const latest = '# 湖上的信\n\n风把云带走了。\n\nNine minutes later.\n\n太阳升起来了。'
  const merged = previous.replace('一朵云停在山腰。', '风把云带走了。')
  const disk = async () => String(await readFile(documentPath, 'utf8')).replaceAll('\r\n', '\n')
  await replace(previous)
  await page.keyboard.press('Control+s')
  await expect.poll(disk).toBe(previous)
  await replace(latest)
  await change('Language', 'ja')
  await expect(page.locator('#state')).toHaveText('未保存')
  assert.equal(await disk(), previous)
  await page.keyboard.press('Control+s')
  await expect.poll(disk).toBe(latest)
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+w')
  await page.keyboard.press('F1')
  await expect(page.locator('.tab.current')).toContainText('執筆ガイド.md')
  await page.keyboard.press('Control+End')
  await expect(page.locator('.qy-diagram[data-status=ready]')).toHaveCount(1, { timeout: 15000 })
  await page.keyboard.press('Control+Shift+t')
  await expect(page.locator('.tab.current')).toContainText('湖上清晨.md')
  await change('表示言語', 'zh-CN')
  record('UI and bundled guides switch live in all three languages, unsaved text preserved')
  await page.locator('.app-menu').click()
  await page.getByRole('menuitem', { name: '版本历史', exact: true }).click()
  await expect(page.locator('.revision-card')).toHaveCount(3, { timeout: 15000 })
  await page.getByLabel('选择第 1 行的差异').check()
  await page.getByLabel('选择第 7 行的差异').check()
  await page.mouse.move(1, 1)
  await page.screenshot({ path: join(home, 'recovery.png') })
  await button(page, '恢复所选').click()
  await expect(page.locator('#warning')).toContainText('手动保存')
  assert.equal(await disk(), latest)
  await page.keyboard.press('Control+z')
  await expect(page.locator('#state')).toHaveText('已保存')
  await page.keyboard.press('Control+Shift+z')
  await expect(page.locator('#state')).toHaveText('未保存')
  await page.keyboard.press('Control+s')
  await expect.poll(disk).toBe(merged)
  record('Exact multi-part restore and a single undo/redo, disk unchanged until explicit save')
  await replace('# 旅行记录\n\n## 山谷\n\n### 山谷中的花\n\n## 岛屿\n\n### 白色的沙滩\n\n')
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  const items = page.locator('.outline-item')
  await expect(items).toHaveCount(5)
  await items.nth(1).locator('.outline-branch').click()
  await expect(items).toHaveCount(4)
  await items.nth(2).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '上移本节' }).click()
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  assert.equal(await disk(), '# 旅行记录\n\n## 岛屿\n\n### 白色的沙滩\n\n## 山谷\n\n### 山谷中的花\n\n')
  record('A sibling move below a collapsed section retains exact headings, spacing and final newlines')
  const settings = await invoke(page, 'load_settings')
  assert.equal(settings.language, 'zh-CN')
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  running = await launch()
  page = running.page
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.locator('.tab.current')).toContainText('湖上清晨.md')
  await expect(page.locator('.outline-item')).toHaveCount(5)
  await button(page, '关闭窗口').click()
  await waitUntilExit(running.child)
  record('Previous session reopened with selected language and latest active document')
  assert.deepEqual(results.errors, [])
  results.passed = true
} catch (e) {
  console.error(e)
  await running?.page
    ?.screenshot({ path: join(home, 'writing-failure.png'), timeout: 3000 })
    .catch(() => {})
  process.exitCode = 1
} finally {
  if (running?.child.exitCode === null) running.child.kill()
  await writeFile(join(home, 'writing.json'), JSON.stringify(results, null, 2))
}

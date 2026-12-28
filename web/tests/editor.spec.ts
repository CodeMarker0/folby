import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'

async function boot(page: Page) {
  await page.goto('/play')
  await ready(page)
}
async function ready(page: Page) {
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 15000 })
}
async function replace(page: Page, text: string) {
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(text)
}
async function openFile(page: Page, body: string, name = '外部.md') {
  const file = page.waitForEvent('filechooser')
  await page.locator('#webbar button').click()
  await (await file).setFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(body) })
  await expect(page.locator('.tab.current')).toContainText(name.slice(0, -3))
}
async function exportFile(page: Page, name: string) {
  const download = page.waitForEvent('download')
  await page.locator('#actions .export').click()
  await page.getByRole('menuitem', { name, exact: true }).click()
  return download
}
async function save(page: Page) {
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toContainText('已保存')
}
test('sample document, theme, source toggle and diagram work without a desktop bridge', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await boot(page)
  await expect(page.locator('#webbar')).toContainText('仅保存在当前浏览器')
  await expect(page.locator('#window')).not.toBeVisible()
  expect(
    await page.evaluate(() => 'testImageHandlers' in window || '__TAURI_INTERNALS__' in window),
  ).toBe(false)
  await expect(page.locator('.qy-image img').first()).toHaveJSProperty('complete', true)
  await page.keyboard.press('Control+/')
  await expect(page.locator('.qy-source')).toBeVisible()
  await page.keyboard.press('Control+/')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await expect(page.locator('.qy-diagram[data-status="ready"]')).toBeAttached({ timeout: 12000 })
  await expect(page.locator('.cm-content table').first()).toBeVisible()
  await page.keyboard.press('Control+,')
  await expect(page.locator('dialog.preferences')).toBeVisible()
  await expect(page.locator('dialog.preferences')).not.toContainText('图床')
  await expect(page.locator('dialog.preferences')).not.toContainText('软件更新')
  expect(errors).toEqual([])
})
test('import and refresh keep properties folded until an explicit edit', async ({ page }) => {
  await boot(page)
  const doc = '---\r\ntitle: 雪夜\r\n---\r\n\r\n# 正文'
  await openFile(page, doc, '雪夜.md')
  const properties = page.locator('.qy-metadata')
  await expect(properties).toHaveText('文档属性')
  await expect(page.locator('.cm-content')).not.toContainText('title:')
  await page.locator('.tab').first().click()
  await page.locator('.tab').filter({ hasText: '雪夜' }).click()
  await expect(properties).toBeVisible()
  await page.keyboard.press('Control+/')
  await expect(page.locator('.qy-source')).toContainText('title: 雪夜')
  await page.keyboard.press('Control+/')
  await expect(properties).toBeVisible()
  await page.reload()
  await ready(page)
  await expect(properties).toBeVisible()
  await properties.click()
  await expect(page.locator('.cm-content')).toContainText('title: 雪夜')
  await page.keyboard.press('Control+End')
  await expect(properties).toBeVisible()
})

test('closing every tab survives reload without a new draft and reopens a recent document', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await boot(page)
  const tab = page.locator('.tab.current')
  const title = await tab.locator('span').first().innerText()
  await tab.locator('.close-tab').click()
  const empty = page.locator('#empty-workspace')
  await expect(empty).toBeVisible()
  await expect(empty.locator('.start-action')).toHaveCount(2)
  await expect(empty.locator('.recent-file').first()).toContainText(title)
  await page.reload()
  await ready(page)
  await expect(page.locator('.tab')).toHaveCount(0)
  await expect(empty).toBeVisible()
  await empty.locator('.recent-file').first().click()
  await expect(tab).toHaveText(title)
  await expect(page.locator('.cm-content')).toBeVisible()
  await expect(empty).toBeHidden()
  expect(errors).toEqual([])
})

test('a site language change updates the playground interface without translating saved text', async ({
  page,
}) => {
  await boot(page)
  await replace(page, '# 保留原稿')
  await save(page)
  await page.goto('/changelog')
  await page.locator('#language').selectOption('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await boot(page)
  await expect(page.locator('#webbar button')).toHaveText('Import Markdown')
  await expect(page.locator('.cm-content')).toContainText('保留原稿')
})

test('import, autosave, rename, refresh, history and exact Markdown export', async ({ page }) => {
  await boot(page)
  const original = '\ufeff# 外部\r\n\r\nFirst 🌱'
  await openFile(page, original)
  const download = await exportFile(page, '下载 Markdown')
  expect(readFileSync(await download.path(), 'utf8')).toBe(original)
  await replace(page, '# 修改\n\nSecond 🌱')
  await expect(page.locator('#state')).toContainText('未保存')
  await expect(page.locator('#state')).toContainText('已保存')
  await page.locator('.tree-node').filter({ hasText: '外部.md' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  await page.locator('dialog input').fill('重命名')
  await page.locator('dialog input').press('Enter')
  await expect(page.locator('.tab.current')).toContainText('重命名')
  await page.waitForTimeout(600)
  await page.reload()
  await ready(page)
  await expect(page.locator('.cm-content')).toContainText('Second 🌱')
  await page.locator('.app-menu').click()
  await page.getByRole('menuitem', { name: '版本历史', exact: true }).click()
  await expect(page.locator('.revision-status')).toContainText('差异')
  await page.getByRole('button', { name: '查看原文', exact: true }).click()
  await expect(page.locator('.snapshot pre')).toContainText('First 🌱')
})
test('untitled draft survives refresh, saves and can be deleted', async ({ page }) => {
  await boot(page)
  await page.locator('#new').getByRole('button', { name: '新建文稿' }).click()
  await replace(page, '# 临时草稿\n\nhello')
  await page.waitForTimeout(1200)
  await page.reload()
  await ready(page)
  await expect(page.locator('#warning')).toContainText('草稿')
  await expect(page.locator('.cm-content')).toContainText('hello')
  await page.keyboard.press('Control+s')
  await expect(page.locator('dialog input')).toHaveValue('临时草稿.md')
  await page.locator('dialog input').press('Enter')
  await expect(page.locator('#state')).toContainText('已保存')
  const entry = page.locator('.tree-node').filter({ hasText: '临时草稿.md' })
  await entry.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除文稿' }).click()
  await page.getByRole('button', { name: '删除文稿', exact: true }).click()
  await expect(entry).toHaveCount(0)
  await page.reload()
  await ready(page)
  await expect(page.locator('.cm-content')).not.toContainText('hello')
})
test('refresh immediately after typing keeps the most recent draft in front', async ({ page }) => {
  await boot(page)
  for (const name of ['第一份', '第二份']) {
    await page.locator('#new').getByRole('button', { name: '新建文稿' }).click()
    await page.keyboard.insertText(name)
    await page.reload()
    await ready(page)
    await expect(page.locator('.cm-content')).toContainText(name)
  }
})
test('local image survives refresh and is packaged in ZIP', async ({ page }) => {
  await boot(page)
  await openFile(page, '# 测试图片\n\n')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  const picker = page.waitForEvent('filechooser')
  await page.locator('#toolbar button[aria-label^="插入图片"]').click()
  await (await picker).setFiles('examples/插图/湖上.webp')
  await expect(page.locator('.qy-image img')).toBeVisible()
  await save(page)
  await page.waitForTimeout(550)
  await page.reload()
  await ready(page)
  await expect(page.locator('.qy-image img')).toBeVisible()
  await page.locator('#actions .export').click()
  await page.getByRole('menuitem', { name: '导出 Markdown 和图片', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '保存 ZIP', exact: true }).click()
  const entries = unzipSync(readFileSync(await (await download).path()))
  expect(new TextDecoder().decode(entries['document.md'])).toContain('assets/image-001.webp')
  expect(
    Buffer.from(entries['assets/image-001.webp']).equals(readFileSync('examples/插图/湖上.webp')),
  ).toBe(true)
})
test('untrusted Markdown cannot execute HTML or load external images', async ({ page }) => {
  const external: string[] = []
  page.on('request', (req) => {
    if (/^https?:/.test(req.url()) && !req.url().startsWith('http://127.0.0.1:4180/'))
      external.push(req.url())
  })
  await boot(page)
  await openFile(
    page,
    '# XSS\n\n<img src=x onerror="window.attacked=true">\n\n![spy](https://example.org/secret.png)\n\n[bad](javascript:alert(1))\n\n| A | B |\n|---|---|\n| <script>alert(1)</script> | $x^2$ |',
  )
  await expect(page.locator('.cm-content .katex').first()).toBeVisible()
  await expect(
    page.locator('.cm-content [onerror], .cm-content script,.cm-content [href^="javascript:"]'),
  ).toHaveCount(0)
  expect(await page.evaluate(() => 'attacked' in window)).toBe(false)
  const html = readFileSync(await (await exportFile(page, '导出 HTML')).path(), 'utf8')
  expect(html).not.toMatch(/<script|<img [^>]*src=x|<img [^>]*https:/i)
  expect(external).toEqual([])
})
test('blocked browser storage warns users and still lets them download text', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get: () => {
        throw new DOMException('Denied', 'SecurityError')
      },
    })
  })
  await boot(page)
  await expect(page.locator('#webbar .local')).toContainText('不可用')
  await replace(page, '草稿可以直接带走')
  const output = await exportFile(page, '下载 Markdown')
  expect(readFileSync(await output.path(), 'utf8')).toBe('草稿可以直接带走')
})

test('a reordered column survives saving, refresh and Markdown export', async ({ page }) => {
  await boot(page)
  const text = 'Intro\n\n| A | B |\n| :--- | ---: |\n| 甲 | $x$ |\n\nEnd'
  await openFile(page, text, '移动.md')
  const headers = page.locator('.qy-table th')
  await headers.first().hover()
  const grip = page.locator('.qy-column-grip')
  await grip.dragTo(headers.last())
  await expect(headers).toHaveText(['B', 'A'])
  await save(page)
  await page.reload()
  await ready(page)
  await expect(headers).toHaveText(['B', 'A'])
  await expect(page.locator('td').first().locator('.katex')).toBeVisible()
  const download = await exportFile(page, '下载 Markdown')
  expect(readFileSync(await download.path(), 'utf8')).toBe(
    'Intro\n\n| B | A |\n| ---: | :--- |\n| $x$ | 甲 |\n\nEnd',
  )
})

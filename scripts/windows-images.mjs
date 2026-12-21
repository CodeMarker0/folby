// Native WebView2 + Rust + real multipart over a private loopback listener.
// Only the bundled illustration is sent. No external host is contacted.
import { createServer } from 'node:http'
import { join } from 'node:path'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'
import {
  home,
  root,
  documentPath,
  results,
  record,
  launch,
  button,
  invoke,
  waitUntilExit,
} from './desktop-test.mjs'

const hosted = 'https://cdn.example.com/preview/lake%28one%29.webp'
const requests = []
let running,
  reply,
  mode = 'ok'
const server = createServer(async (req, res) => {
  const blocks = []
  for await (const block of req) blocks.push(block)
  const bytes = Buffer.concat(blocks)
  requests.push({ path: req.url, method: req.method, bytes, headers: req.headers })
  if (mode === 'delay') await new Promise((resolve) => (reply = resolve))
  if (mode === 'error') res.writeHead(403, { 'Content-Type': 'application/json' })
  else res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(
    JSON.stringify(
      mode === 'error'
        ? { message: 'never echo this failure string' }
        : { success: true, result: [hosted.replace('%28', '(').replace('%29', ')')] },
    ),
  )
})
const token = 'only-test-secret-61'
const data = join(home, 'FolbyData')
async function openImage(page) {
  const target = page.locator('.qy-image').first()
  await expect(target.locator('img')).toBeVisible()
  await target.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '上传至图床', exact: true }).click()
}
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  await mkdir(data, { recursive: true })
  await writeFile(join(data, 'settings.json'), JSON.stringify({ language: 'zh-CN' }))
  running = await launch()
  const { page, child } = running
  const expected = await readFile(join(root, '插图', '湖上.webp'))
  const original = await readFile(documentPath)
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '图片', exact: true }).click()
  await page.getByLabel('上传服务').selectOption('picgo')
  await page.getByLabel('本机端口').fill(String(server.address().port))
  await page.screenshot({ path: join(home, 'image-settings.png') })
  await page.keyboard.press('Escape')
  await openImage(page)
  await button(page, '取消').click()
  assert.equal(requests.length, 0)
  record('Opening a file, configuring the host and canceling never contacted PicGo')
  await openImage(page)
  await page.getByLabel('访问令牌').fill(token)
  await button(page, '确认上传').click()
  await expect(page.locator('.qy-image').first()).toHaveAttribute('data-qy-src', hosted)
  assert.equal(requests.length, 1)
  const r = requests[0]
  assert.equal(r.path, '/upload')
  assert.equal(r.method, 'POST')
  assert.equal(r.headers.authorization, 'Bearer ' + token)
  assert.match(r.headers['content-type'], /^multipart\/form-data/)
  assert(r.bytes.includes(Buffer.from('name="files"')))
  assert.match(r.bytes.subarray(0, 512).toString('latin1'), /filename="folby-[a-f0-9]{32}\.webp"/)
  assert(r.bytes.includes(expected), 'exact original image bytes')
  assert(!r.bytes.includes(Buffer.from('湖上')))
  assert(!r.bytes.includes(Buffer.from(home)))
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  const updated = await readFile(documentPath, 'utf8')
  assert(updated.includes(hosted))
  assert(!updated.includes(token))
  await page.keyboard.press('Control+z')
  await expect(page.locator('.qy-image img')).toBeVisible()
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  assert.deepEqual(await readFile(documentPath), original)
  assert.deepEqual(await readFile(join(root, '插图', '湖上.webp')), expected)
  assert(!JSON.stringify(await invoke(page, 'load_settings')).includes(token))
  record(
    'Native multipart and auth, filename privacy, URL escaping, disk save, one undo and original preserved',
  )
  mode = 'error'
  await openImage(page)
  await button(page, '确认上传').click()
  await expect(page.locator('.toast.error')).toContainText('拒绝访问')
  assert(!(await page.locator('body').innerText()).includes('never echo'))
  await expect(page.locator('#state')).toHaveText('已保存')
  assert.equal(requests[1].headers.authorization, undefined)
  record('HTTP 403 did not leak response bodies or reuse the previous access token')
  mode = 'delay'
  await openImage(page)
  await button(page, '确认上传').click()
  await expect.poll(() => requests.length).toBe(3)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('另一篇文稿')
  reply()
  await expect(page.getByLabel('图片链接')).toHaveValue(hosted)
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-content')).toHaveText('另一篇文稿')
  await page.keyboard.press('Control+w')
  await button(page, '不保存').click()
  await expect(page.locator('.qy-image img')).toBeVisible()
  record('A late response after switching tabs did not change either document')
  await page.keyboard.press('F1')
  await expect(page.locator('.tab.current')).toContainText('写作指南')
  await page.keyboard.press('Control+End')
  await expect(page.locator('.qy-diagram[data-status="ready"]')).toHaveCount(1, { timeout: 20000 })
  await page.screenshot({ path: join(home, 'diagram.png') })
  record('Production Worker rendered a Mermaid chart in the desktop writing guide')
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  await sleep(100)
  assert(!String(await readFile(join(data, 'settings.json'))).includes(token))
  assert(
    results.errors.every((e) => e.includes('拒绝访问')),
    JSON.stringify(results.errors),
  )
  results.passed = true
} catch (e) {
  console.error(e)
  await running?.page
    ?.screenshot({ path: join(home, 'images-failure.png'), timeout: 3000 })
    .catch(() => {})
  process.exitCode = 1
} finally {
  reply?.()
  server.closeAllConnections()
  server.close()
  if (running?.child.exitCode === null) running.child.kill()
  await writeFile(join(home, 'images.json'), JSON.stringify(results, null, 2))
}

// Opt in to a real download of the public sample with --online.
import { join } from 'node:path'
import { writeFile, readFile, copyFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { home, results, record, launch, waitUntilExit, button } from './desktop-test.mjs'

const online = process.argv.includes('--online')
const path = join(home, '配图与公式.md')
const pixel =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWMwatryHwAEugJoIULKMgAAAABJRU5ErkJggg=='
const url =
  'https://raw.githubusercontent.com/CodeMarker0/folby/master/' + encodeURI('examples/插图/湖上.webp')
const image = online ? url : '晨雾.webp'
const source = [
  '# 湖上清晨',
  '',
  '| 插图 | 手记 | 公式 |',
  '| :--- | :--- | :---: |',
  '| ![湖光](晨雾.webp) | > 溪云初起 | $E=mc^2$ |',
  '| ![雾色](' + image + ') | 清晨 ![像素](' + pixel + ') | $$\\frac{1}{2}$$ |',
  '',
  '```rust',
  'fn main() {',
  '    println!("你好，世界");',
  '}',
  '```',
].join('\n')
await copyFile('examples/插图/湖上.webp', join(home, '晨雾.webp'))
await writeFile(path, source)
let running
try {
  running = await launch(path)
  const { page, child } = running
  const images = page.locator('.qy-table img')
  await expect(page.locator('.qy-table .katex')).toHaveCount(2)
  await expect(page.locator('.qy-table .katex-display')).toHaveCount(1)
  await expect(page.locator('.qy-table blockquote')).toHaveText('溪云初起')
  await expect(page.locator('.qy-table img[alt="湖光"]')).toHaveAttribute('src', /^blob:/)
  await expect(page.locator('.qy-table img[alt="像素"]')).toHaveAttribute('src', /^data:image\/png;/)
  const second = page.locator('.qy-table img[alt="雾色"]')
  await expect(second).toHaveAttribute('src', /^blob:/, { timeout: online ? 40000 : 5000 })
  await images.evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())))
  const sizes = await images.evaluateAll((imgs) => imgs.map((img) => img.naturalWidth))
  assert(sizes[0] > 100 && sizes[1] === sizes[0] && sizes[2] === 1)
  record('Rendered local WebP, embedded PNG, quote, inline math and display math in cells')
  if (online) record('Fetched and decoded the HTTPS sample automatically via Rust')
  const numbers = page.locator('[data-qy-code-line]')
  assert.deepEqual(await numbers.evaluateAll((lines) => lines.map((l) => l.dataset.qyCodeLine)), [
    '1',
    '2',
    '3',
  ])
  await expect(page.locator('#state')).toHaveText('已保存')
  await page.screenshot({ path: join(home, 'media.png') })
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('继续写作')
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  assert.equal(await readFile(path, 'utf8'), source + '\n继续写作')
  record('Code numbers stay out of the file and typing at EOF preserves the closing fence')
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  assert.deepEqual(results.errors, [])
  results.passed = true
} catch (error) {
  await running?.page.screenshot({ path: join(home, 'failure.png'), timeout: 3000 }).catch(() => {})
  throw error
} finally {
  if (running?.child.exitCode === null) running.child.kill()
  await writeFile(join(home, 'media.json'), JSON.stringify(results, null, 2))
}

// Diagnostic, not a GC scheduling assertion. This does not record or touch
// any files in the desktop editor. Only the development host is used.
import { strict as assert } from 'node:assert'
import { writeFile, mkdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'vite'
import { chromium, webkit, expect } from '@playwright/test'

const web = process.env.FOLBY_WEBKIT === '1'
const name = web ? 'webkit' : 'chrome'
const port = web ? 15311 : 15310
const rounds = Number(process.env.FOLBY_RETENTION_ROUNDS || 600)
assert(Number.isInteger(rounds) && rounds >= 20 && rounds % 4 === 0 && rounds < 10000)
process.env.FOLBY_TEST_PORT = String(port)
const server = await createServer({
  logLevel: 'error',
  server: { host: '127.0.0.1', strictPort: true, port, hmr: false, watch: null },
})
let browser
const report = { engine: name, plannedRounds: rounds, samples: [], errors: [], passed: false }
const path = '.dev/retention-' + name + '-' + Date.now() + '.json'
await mkdir('.dev', { recursive: true })
console.log('Output', path)
try {
  await server.listen()
  browser = web ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  report.version = browser.version()
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1232, height: 812 } })
  page.on('pageerror', (e) => report.errors.push(e.message))
  await page.goto('http://127.0.0.1:' + port)
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  await expect(page.locator('.tab')).toHaveCount(2)
  report.units = await page.evaluate(async () => {
    window.sampleEditor = await import('/tests/retention.client.mjs')
    return window.sampleEditor.initialize()
  })
  await sleep(900)
  const cdp = web ? null : await page.context().newCDPSession(page)
  const start = performance.now()
  async function sample(round, phase) {
    await sleep(350)
    await page.requestGC()
    await sleep(100)
    await page.requestGC()
    const counts = await page.evaluate(() => window.sampleEditor.observe())
    const row = { round, phase, sec: Math.round((performance.now() - start) / 1000), counts }
    if (cdp) {
      row.jsUsed = (await cdp.send('Runtime.getHeapUsage')).usedSize
      row.dom = await cdp.send('Memory.getDOMCounters')
    }
    report.samples.push(row)
    console.log(JSON.stringify(row))
    await writeFile(path, JSON.stringify(report, null, 2))
  }
  for (let i = 0; i < rounds; i++) {
    await page.evaluate((i) => window.sampleEditor.switchAndEdit(i), i)
    await sleep(200)
    if ((i + 1) % 60 === 0 || i + 1 === rounds) await sample(i + 1, 'editing')
  }
  for (const n of [2, 1]) {
    await page.keyboard.press('Control+w')
    const button = page.getByRole('button', { name: '不保存', exact: true })
    await button.click()
    await expect(page.locator('.tab')).toHaveCount(1)
    await expect(page.locator('#workspace')).not.toHaveAttribute('inert')
    if (n === 1) await expect(page.locator('.cm-placeholder')).toBeVisible()
    else await expect(page.locator('.cm-content')).toContainText('你好！')
  }
  await sample(rounds, 'closed')
  await sleep(2500)
  await sample(rounds, 'settled')
  assert.deepEqual(report.errors, [])
  report.passed = true
} finally {
  await writeFile(path, JSON.stringify(report, null, 2))
  await browser?.close()
  await server.close()
}

// Exercise a disposable release binary only. No OS-level keyboard or clipboard.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { strict as assert } from 'node:assert'
import { expect } from '@playwright/test'
import { home, launch, results, button, waitUntilExit, invoke } from './desktop-test.mjs'

import {
  duration,
  delay,
  continueRun,
  sampleDue,
  pauseBetween,
  switchTimes,
  report,
  notes,
  start,
  summary,
  saveTimes,
  keyTimes,
  verify,
  measure,
  ime,
} from './endurance-kit.mjs'
let proc
const sample = (cdp, label) => measure(cdp, label, proc.child.pid)
try {
  proc = await launch(...notes.map((n) => n.path))
  const { page, child } = proc
  await expect(page.locator('.tab')).toHaveCount(notes.length)
  const cdp = await page.context().newCDPSession(page)
  await sample(cdp, 'launch')
  let next = Date.now() + Math.min(60000, duration / 3)

  for (let round = 0; continueRun(round, 4); round++) {
    const i = round % notes.length
    const n = notes[i]
    const switched = performance.now()
    await page
      .locator('.tab')
      .filter({ hasText: '第' + i + '篇' })
      .click({ position: { x: 30, y: 20 } })
    await expect(page.locator('.tab.current')).toContainText('第' + i + '篇')
    switchTimes.push(performance.now() - switched)
    await page.keyboard.press('Control+End')
    if (round % 5 === 3) await page.keyboard.press('Control+e')
    const before = performance.now()
    const stamp = '（' + round + '）'
    await page.keyboard.insertText(stamp)
    n.text += stamp
    await ime(cdp, 'zhongwenxiezuo', '中文写作')
    n.text += '中文写作'
    if (round % 3 === 1) {
      await page.keyboard.press('Control+z')
      await page.keyboard.press(process.env.FOLBY_REDO || 'Control+y')
      results.undos++
    }
    await page.keyboard.insertText('。')
    n.text += '。'
    keyTimes.push(performance.now() - before)
    await expect(page.locator('#state')).toContainText('未保存')
    const saveAt = performance.now()
    await page.keyboard.press('Control+s')
    await expect(page.locator('#state')).toHaveText('已保存', { timeout: 15000 })
    saveTimes.push(performance.now() - saveAt)
    await verify(n)
    if (round % 8 === 4) {
      await page.keyboard.press('Control+n')
      await ime(cdp, 'nihao', '你好')
      await page.keyboard.press('Control+w')
      await button(page, '不保存').click()
      await expect(page.locator('.tab')).toHaveCount(notes.length)
    }
    if (round % 12 === 8) {
      await page.keyboard.press('Control+f')
      const field = page.locator('.qy-find [name=search]')
      await field.fill('Folby')
      await field.press('Escape')
      await expect(page.locator('.qy-find')).toHaveCount(0)
    }
    if (round % 10 === 1) await button(page, '切换主题').click()
    if (round % 17 === 8) {
      await page.keyboard.press('F8')
      await page.keyboard.press('Escape')
    }
    if (round % 26 === 2 && delay >= 1000) {
      await pause(500)
      const drafts = await invoke(page, 'list_drafts')
      assert.equal(drafts.length, 0)
      const history = await invoke(page, 'list_history', { path: n.path })
      assert(history.length <= 40)
      assert(history.length > 0)
    }
    results.rounds++
    if (sampleDue(next)) {
      await sample(cdp, 'writing')
      next = Date.now() + Math.max(5000, Math.min(300000, duration / 6))
    }
    if (results.errors.length) throw Error(results.errors.join('\n'))
    await pauseBetween()
  }
  for (const note of notes) await verify(note)
  await sample(cdp, 'end')
  await cdp.send('HeapProfiler.collectGarbage')
  await sample(cdp, 'explicit GC after test')
  // The low-memory probe is outside the measured editing loop. Never
  // promote post-probe numbers as normal active memory consumption.
  if (process.env.FOLBY_PROBE_LOW === '1') {
    await invoke(page, 'webview_idle', { idle: true })
    await pause(12000)
    await sample(cdp, 'WebView2 low memory target')
    await invoke(page, 'webview_idle', { idle: false })
  }
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  results.passed = true
} catch (e) {
  results.failure = String(e)
  console.error(e)
  await proc?.page.screenshot({ path: join(home, 'failure.png'), timeout: 2500 }).catch(() => {})
  process.exitCode = 1
} finally {
  results.saveMs = summary(saveTimes)
  results.switchMs = summary(switchTimes)
  results.inputBatchMs = summary(keyTimes)
  results.durationSec = Math.round((Date.now() - start) / 1000)
  if (proc?.child.exitCode === null) proc.child.kill()
  await writeFile(report, JSON.stringify(results, null, 2))
  console.log(
    'finished',
    JSON.stringify({
      passed: results.passed,
      verified: results.verified,
      rounds: results.rounds,
      save: results.saveMs,
    }),
  )
}

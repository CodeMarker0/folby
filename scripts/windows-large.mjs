// Verify large manuscript transport, auto-recovery and an external conflict.
// All writes and forced shutdowns are confined to the temporary portable copy.
import { strict as assert } from 'node:assert'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { connectApp } from './raw-session.mjs'
import { home, results, record, waitUntilExit } from './desktop-test.mjs'

const path = join(home, '混排 𠀀 🌲.md')
const nl = '\r\n'
const intro =
  '甲乙丙丁。每一次翻页都在原稿里留下线索。**重点** 和 [引用](#开场) 。The lake at dawn. "First draft" \\path 𠀀 🌲'
const section = (n) => '## 第 ' + n + ' 节' + nl + nl + (intro + nl + nl).repeat(10)
const target = Number(process.env.FOLBY_LARGE_MIB || 8) * 1024 * 1024
assert(target >= 2 * 1024 * 1024 && target <= 29 * 1024 * 1024)
const parts = ['\uFEFF# 开场' + nl + nl]
let size = Buffer.byteLength(parts[0])
while (size < target) {
  const item = section(parts.length)
  parts.push(item)
  size += Buffer.byteLength(item)
}
let body = parts.join('') + '文末'
results.fixture = {
  bytes: Buffer.byteLength(body),
  units: body.length,
  lines: body.split(nl).length,
  headings: parts.length,
}
await writeFile(path, body)
let test
const read = () => readFile(path, 'utf8')
const until = async (expression, timeout = 30000) => {
  const end = performance.now() + timeout
  while (performance.now() < end) {
    if (await test.evaluate(expression)) return
    await pause(45)
  }
  throw Error('Timeout waiting for ' + expression)
}
const status = "document.querySelector('#state').textContent"
const drafts = "window.__TAURI_INTERNALS__.invoke('list_draft_ids').then(ids=>ids.length)"
const ctrl = (k) => test.key(k, 'Key' + k.toUpperCase(), k.toUpperCase().charCodeAt(0))
const metrics = async (label) => {
  const memory = await test.send('Runtime.getHeapUsage')
  const counters = await test.send('Memory.getDOMCounters')
  const row = { label, jsMiB: Math.round(memory.usedSize / 104857.6) / 10, ...counters }
  results.samples ??= []
  results.samples.push(row)
}
try {
  const begin = performance.now()
  test = await connectApp(path)
  await until("document.querySelector('.tab.current')?.textContent.includes('混排')")
  results.openMs = Math.round(performance.now() - begin)
  await test.key('End', 'End', 35)
  await until("document.querySelector('.cm-content').innerText.includes('文末')")
  await pause(500)
  await metrics('opened')
  const times = []
  for (let i = 0; i < 35; i++) {
    const text = i % 3 === 0 ? '🌲' : '试'
    const t = performance.now()
    await test.send('Input.insertText', { text })
    if (i >= 5) times.push(performance.now() - t)
    body += text
    await pause(35)
  }
  times.sort((a, b) => a - b)
  results.inputMs = { n: times.length, median: times[14], p95: times[28], max: times[29] }
  await until(status + "==='未保存'")
  const save = performance.now()
  await ctrl('s')
  await until(status + "==='已保存'")
  results.saveMs = Math.round(performance.now() - save)
  assert((await read()) === body, 'Initial save changed the file outside the final insertion')
  await metrics('saved')
  await until(drafts + '.then(n=>n===0)')
  record('Full byte comparison after appending CJK and emoji to BOM + CRLF text')
  const unsaved = '【意外中断后找回的段落】'
  await test.send('Input.insertText', { text: unsaved })
  await until(drafts + '.then(n=>n===1)')
  assert((await read()) === body)
  test.dispose()
  await waitUntilExit(test.child)
  await pause(650)
  test = await connectApp()
  await until("document.querySelector('#warning').innerText.includes('恢复')")
  await ctrl('s')
  await until(status + "==='已保存'")
  body += unsaved
  assert((await read()) === body, 'Recovered file or its line endings changed')
  await until(drafts + '.then(n=>n===0)')
  record(
    'Killed only this test app after the recovery draft became visible, reopened, saved and verified the entire file',
  )
  await test.key('End', 'End', 35)
  await test.send('Input.insertText', { text: '内存修改' })
  const external = body + '另一个程序的内容'
  await writeFile(path, external)
  await ctrl('s')
  await until("!!document.querySelector('dialog.confirm[open]')")
  await test.key('Escape', 'Escape', 27, 0)
  await until("!document.querySelector('dialog.confirm[open]')")
  assert((await read()) === external)
  await until(drafts + '.then(n=>n===1)')
  record('External conflict kept both the changed disk file and the recovery draft after cancellation')
  await metrics('after conflict')
  await test.evaluate("document.querySelector('.win-close').click()")
  await until("!!document.querySelector('dialog.confirm[open]')")
  await test.evaluate(
    "Array.from(document.querySelectorAll('dialog.confirm button')).find(b=>b.textContent==='不保存').click()",
  )
  await waitUntilExit(test.child)
  assert((await read()) === external)
  results.passed = true
} catch (e) {
  console.error(e)
  process.exitCode = 1
  results.failure = String(e)
} finally {
  test?.dispose()
  await writeFile(join(home, 'large.json'), JSON.stringify(results, null, 2))
  console.log(
    'Result',
    JSON.stringify({
      passed: results.passed,
      fixture: results.fixture,
      open: results.openMs,
      input: results.inputMs,
      save: results.saveMs,
    }),
  )
}

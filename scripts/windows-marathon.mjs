// Exercise a disposable release binary only. No OS-level keyboard or clipboard.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { strict as assert } from 'node:assert'
import { connectApp } from './raw-session.mjs'
import { home, results, waitUntilExit } from './desktop-test.mjs'

import {
  duration,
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

// Native endurance run without DevTools network response retention. All
// keyboard and IME input is sent only to this disposable WebView2 instance.
const until = async (expression) => {
  const stop = Date.now() + 20000
  while (Date.now() < stop) {
    if (await proc.evaluate(expression)) return
    await pause(24)
  }
  throw Error('Timed out waiting for ' + expression + ' in round ' + results.rounds)
}
const click = async (label) => {
  const expression =
    "Array.from(document.querySelectorAll('button')).find(b=>(b.getAttribute('aria-label')||b.textContent)===" +
    JSON.stringify(label) +
    '&&b.offsetWidth&&!b.disabled)'
  await until('!!' + expression)
  await proc.evaluate('(' + expression + ').click()')
}
try {
  proc = await connectApp(...notes.map((n) => n.path))
  const { evaluate, send, key, child } = proc
  const ctrl = (name, modifiers = 2) =>
    key(name.toLowerCase(), 'Key' + name.toUpperCase(), name.toUpperCase().charCodeAt(0), modifiers)
  const insert = (text) => send('Input.insertText', { text })
  await until("document.querySelectorAll('.tab').length===" + notes.length)
  await evaluate(
    "window.addEventListener('error',event=>document.body.dataset.runtimeIssue=event.message);window.addEventListener('unhandledrejection',event=>document.body.dataset.runtimeIssue=String(event.reason))",
  )
  // An external window can end the native preedit before the next
  // synthetic CDP command. Record the event boundaries independently of the
  // disk comparison. Never reconstruct or erase a commit based on its text.
  await evaluate(`(() => {
    const r = window.folbyImeTrace = { starts: 0, ends: 0, focus: 0, blur: 0, duringPreedit: 0, recent: [] }
    const track = (e) => {
      r.recent.push({ type: e.type, time: Math.round(performance.now()), length: e.data?.length, trusted: e.isTrusted })
      if (r.recent.length > 12) r.recent.shift()
    }
    addEventListener('compositionstart', e => { r.starts++; track(e) }, true)
    addEventListener('compositionend', e => { r.ends++; track(e) }, true)
    addEventListener('focus', e => { r.focus++; track(e) })
    addEventListener('blur', e => { r.blur++; if (r.starts > r.ends) r.duringPreedit++; track(e) })
  })()`)
  await sample(proc, 'launch')
  let next = Date.now() + Math.min(60000, duration / 4)
  for (let round = 0; continueRun(round, 6); round++) {
    const i = round % notes.length
    const n = notes[i]
    const switched = performance.now()
    await evaluate("document.querySelectorAll('.tab')[" + i + '].click()')
    await until("document.querySelector('.tab.current')?.textContent.includes('第" + i + "篇')")
    await evaluate("document.querySelector('.cm-content').focus()")
    switchTimes.push(performance.now() - switched)
    await key('End', 'End', 35)
    if (round % 5 === 3) await ctrl('e')
    const before = performance.now()
    const stamp = '（' + round + '）'
    await insert(stamp)
    await ime(proc, 'zhongwenxiezuo', '中文写作')
    n.text += stamp + '中文写作'
    if (round % 3 === 1) {
      await ctrl('z')
      if (round % 2) await ctrl('z', 10)
      else await ctrl('y')
      results.undos++
    }
    await insert('。')
    n.text += '。'
    keyTimes.push(performance.now() - before)
    await until("document.querySelector('#state').textContent==='未保存'")
    const saved = performance.now()
    await ctrl('s')
    await until("document.querySelector('#state').textContent==='已保存'")
    saveTimes.push(performance.now() - saved)
    await verify(n)
    if (round % 8 === 4) {
      await ctrl('n')
      await ime(proc, 'nihao', '你好')
      await ctrl('w')
      await click('不保存')
      await until(
        "document.querySelectorAll('.tab').length===" +
          notes.length +
          "&&!document.querySelector('dialog[open]')",
      )
    }
    if (round % 12 === 8) {
      await ctrl('f')
      await until("!!document.querySelector('.qy-find [name=search]')")
      await insert('Folby')
      await key('Escape', 'Escape', 27, 0)
      await until("!document.querySelector('.qy-find')")
    }
    if (round % 10 === 1) await click('切换主题')
    if (round % 17 === 8) {
      await key('F8', 'F8', 119, 0)
      await key('Escape', 'Escape', 27, 0)
    }
    if (round % 26 === 2) {
      await pause(500)
      const history = await evaluate(
        "window.__TAURI_INTERNALS__.invoke('list_history',{path:" + JSON.stringify(n.path) + '})',
      )
      assert(history.length > 0 && history.length <= 40)
      assert.equal((await evaluate("window.__TAURI_INTERNALS__.invoke('list_draft_ids')")).length, 0)
    }
    results.rounds++
    const problem = await evaluate("document.body.dataset.runtimeIssue||''")
    if (problem) throw Error(problem)
    if (sampleDue(next)) {
      await sample(proc, 'writing')
      next = Date.now() + Math.max(5000, Math.min(300000, duration / 6))
    }
    await pauseBetween()
  }
  for (const note of notes) await verify(note)
  results.imeTrace = await evaluate('window.folbyImeTrace')
  assert.equal(results.imeTrace.starts, results.compositions, 'Unexpected native composition count')
  assert.equal(results.imeTrace.ends, results.compositions, 'Unfinished or split native composition')
  await sample(proc, 'end')
  await send('HeapProfiler.collectGarbage')
  await sample(proc, 'explicit GC after test')
  await click('关闭窗口')
  await waitUntilExit(child)
  results.passed = true
} catch (e) {
  if (proc && !results.imeTrace)
    results.imeTrace = await proc.evaluate('window.folbyImeTrace').catch(() => undefined)
  results.failure = String(e)
  console.error(e)
  process.exitCode = 1
} finally {
  results.saveMs = summary(saveTimes)
  results.switchMs = summary(switchTimes)
  results.inputBatchMs = summary(keyTimes)
  results.durationSec = Math.round((Date.now() - start) / 1000)
  proc?.dispose()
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

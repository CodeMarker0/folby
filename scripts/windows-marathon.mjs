// Exercise a disposable release binary only. No OS-level keyboard or clipboard.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { strict as assert } from 'node:assert'
import { connectApp } from './raw-session.mjs'
import { createSampler, summary } from './desktop-metrics.mjs'
import { home, results, waitUntilExit } from './desktop-test.mjs'

// Fixed rounds compare the same edits and end on the same tab across builds.
const rounds = Number(process.env.FOLBY_SOAK_ROUNDS || 0)
assert(Number.isSafeInteger(rounds) && rounds >= 0)
const interval = Math.max(1, Math.floor(rounds / 6))
const continueRun = (round, minimum) =>
  rounds ? round < rounds : round < minimum || Date.now() - start < duration
const sampleDue = (next) =>
  rounds ? results.rounds < rounds && results.rounds % interval === 0 : Date.now() > next
function pauseBetween() {
  if (continueRun(results.rounds, 0))
    return pause(rounds ? delay : Math.min(delay, Math.max(0, duration - (Date.now() - start))))
}

const duration = Number(process.env.FOLBY_SOAK_MINUTES || 1) * 60000
const delay = Number(process.env.FOLBY_SOAK_PAUSE || 500)
assert(Number.isFinite(duration) && duration > 0 && delay >= 0)
const report = join(home, 'endurance.json')
const notes = []
const intro = '在山与海之间，**松涛**从窗前掠过。In the afternoon, the river was calm.\n\n'
const maximum = Number(process.env.FOLBY_LARGE_SECTIONS || 540)
assert(Number.isInteger(maximum) && maximum >= 100 && maximum <= 14000)
for (const [i, n] of [2, 7, 55, 110, maximum, 35].entries()) {
  const path = join(home, '第' + i + '篇 随笔.md')
  const text =
    '# 测试 ' +
    i +
    '\n\n' +
    Array.from({ length: n }, (_, n) => '## 章节 ' + n + '\n\n' + intro.repeat(10)).join('') +
    '续写'
  const bom = i % 2 === 0 ? '\ufeff' : '',
    nl = i % 2 === 0 ? '\r\n' : '\n'
  notes.push({ path, text, bom, nl })
  await writeFile(path, bom + text.replaceAll('\n', nl))
}
results.fixture = notes.map((n) => Buffer.byteLength(n.text))
results.pauseBetweenRoundsMs = delay
if (rounds) results.plannedRounds = rounds
else results.plannedMinutes = duration / 60000
results.verified = 0
results.compositions = 0
results.undos = 0
results.rounds = 0
results.started = new Date().toISOString()
const start = Date.now()
const switchTimes = [],
  saveTimes = [],
  keyTimes = []
async function verify(n) {
  const disk = await readFile(n.path, 'utf8')
  const wanted = n.bom + n.text.replaceAll('\n', n.nl)
  if (wanted !== disk) {
    let i = 0
    while (i < Math.min(wanted.length, disk.length) && wanted[i] === disk[i]) i++
    throw Error(
      'Disk mismatch at ' +
        i +
        ' in ' +
        n.path +
        '; expected ' +
        JSON.stringify(wanted.slice(i, i + 50)) +
        ' got ' +
        JSON.stringify(disk.slice(i, i + 50)),
    )
  }
  results.verified++
}
async function ime(cdp, pinyin, text) {
  for (let j = 1; j <= pinyin.length; j++) {
    await cdp.send('Input.imeSetComposition', {
      text: pinyin.slice(0, j),
      selectionStart: j,
      selectionEnd: j,
    })
  }
  await cdp.send('Input.insertText', { text })
  results.compositions++
}

let proc
const sample = createSampler(home, results, report, start)
const click = async (label) => {
  const expression =
    "Array.from(document.querySelectorAll('button')).find(b=>(b.getAttribute('aria-label')||b.textContent)===" +
    JSON.stringify(label) +
    '&&b.offsetWidth&&!b.disabled)'
  await proc.until('!!' + expression)
  await proc.evaluate('(' + expression + ').click()')
}
try {
  proc = await connectApp(...notes.map((n) => n.path))
  const { evaluate, send, key, child, ctrl, insert, until } = proc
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
  if (process.env.FOLBY_PROBE_LOW === '1') {
    await evaluate("window.__TAURI_INTERNALS__.invoke('webview_idle', {idle:true})")
    await pause(12000)
    await sample(proc, 'WebView2 low memory target')
    await evaluate("window.__TAURI_INTERNALS__.invoke('webview_idle', {idle:false})")
  }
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
  results.durationSec = Math.ceil((Date.now() - start) / 1000)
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

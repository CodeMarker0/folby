// Isolated WebView2 benchmark for sustained work and restored sessions.
// Use "node scripts/profile-tabs.mjs path/to/portable-directory".
import { mib, processTree, summary } from './desktop-metrics.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { writeFile, readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { home, waitUntilExit, results } from './desktop-test.mjs'
import { connectApp } from './raw-session.mjs'

const count = Number(process.env.FOLBY_TABS || 16)
const cycles = Number(process.env.FOLBY_CYCLES || 3)
const label = (i) => '长文稿 ' + String(i).padStart(2, '0')
const files = []
const base =
  '## 山海\n\n一片云从岸边升起来。在风中写下 **Markdown** 文稿，下一站还是湖边。Testing 2026. '.repeat(
    5,
  ) + '\n\n'
const folder = join(home, '长文切换')
await mkdir(folder)
for (let i = 0; i < count; i++) {
  const path = join(folder, label(i) + '.md')
  files.push(path)
  const content =
    '# 第 ' +
    i +
    ' 篇\n\n' +
    Array.from({ length: 260 }, (_, n) => '## 章节 ' + n + '\n\n' + base.repeat(9)).join('\n') +
    '\n文末 ' +
    i +
    '\n'
  await writeFile(path, content)
  if (!i) results.fixture = { bytes: Buffer.byteLength(content), units: content.length, count, cycles }
}
let proc
results.samples = []
results.switches = []
const inspect = async (label) => {
  const { child } = proc
  const cdp = proc
  await wait(1000)
  const heapBefore = (await cdp.send('Runtime.getHeapUsage')).usedSize
  await cdp.send('HeapProfiler.collectGarbage')
  const heap = (await cdp.send('Runtime.getHeapUsage')).usedSize
  const counters = await cdp.send('Memory.getDOMCounters')
  const privateBytes = processTree(child.pid).reduce((sum, p) => sum + p.PrivateMemorySize64, 0)
  assert(privateBytes > 0)
  const data = {
    label,
    totalPrivateMiB: mib(privateBytes),
    jsBeforeGcMiB: mib(heapBefore),
    jsAfterGcMiB: mib(heap),
    ...counters,
  }
  console.log(JSON.stringify(data))
  results.samples.push(data)
}
async function exit() {
  await proc.evaluate("document.querySelector('.win-close').click()")
  await waitUntilExit(proc.child)
  proc.dispose()
  await wait(500)
}
const until = (expression) => proc.until(expression, 30000)
const tabCount = (n) => until("document.querySelectorAll('.tab').length===" + n)
async function launch(...args) {
  const begin = performance.now()
  proc = await connectApp(...args)
  await tabCount(count)
  const row = await proc.evaluate(
    "({navigation: Math.round(performance.getEntriesByName('folby-ready')[0]?.startTime??performance.now()),title:document.title})",
  )
  const run = { elapsed: Math.round(performance.now() - begin), ...row }
  results.runs.push(run)
  console.log(JSON.stringify(run))
}
try {
  await launch(...files)
  await inspect('command line')
  await exit()
  await launch()
  assert.equal(
    await proc.evaluate("document.querySelector('.tab.current').textContent"),
    label(count - 1),
  )
  await inspect('restored')
  for (let c = 0; c < cycles; c++) {
    const times = []
    for (let i = 0; i < count; i++) {
      // Measure dispatch to the second frame inside the WebView. The
      // debugger process never handles or retains manuscript payloads.
      const before = await proc.evaluate('performance.now()')
      await proc.key('Tab', 'Tab', 9)
      await until("document.querySelector('.cm-content').innerText.includes('第 " + i + " 篇')")
      const now = await proc.evaluate(
        'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(performance.now()))))',
      )
      times.push(now - before)
    }
    const { count: n, ...metrics } = summary(times)
    const data = { n, ...metrics }
    results.switches.push(data)
    console.log('tab switches', c, JSON.stringify(data))
    await inspect('cycle ' + (c + 1))
  }
  for (let i = count - 1; i > 0; i--) {
    await proc.key('w', 'KeyW', 87)
    await tabCount(i)
  }
  await wait(2000)
  await inspect('one left')
  await proc.key('n', 'KeyN', 78)
  await tabCount(2)
  await proc.evaluate("document.querySelector('.tab .close-tab').click()")
  await tabCount(1)
  await inspect('all closed')
  await exit()
  for (let i = 0; i < count; i++) assert((await readFile(files[i], 'utf8')).endsWith('文末 ' + i + '\n'))
  assert.deepEqual(results.errors, [])
  results.passed = true
} finally {
  proc?.dispose()
  await writeFile(join(home, 'profile.json'), JSON.stringify(results, null, 2))
}

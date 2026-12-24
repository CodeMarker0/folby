// Pair on the same machine, once with headings and once with equal length
// plain lines. Only local, disposable documents are created or edited.
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { setTimeout as pause } from 'node:timers/promises'
import { home, waitUntilExit } from './desktop-test.mjs'
import { mib, processTree } from './desktop-metrics.mjs'
import { connectApp } from './raw-session.mjs'

const plain = process.env.FOLBY_CONTROL === '1'
const length = Number(process.env.FOLBY_ROUNDS || 600)
const settle = Number(process.env.FOLBY_SETTLE || 60)
assert(Number.isInteger(length) && length % 2 === 0 && length >= 10 && length <= 5000)
assert(Number.isInteger(settle) && settle >= 1 && settle <= 600)
const section =
  '## 云与光\n\n在水上的清晨，**松树**下有一条小路。 A quiet morning on the lake, reflected in the pine trees. 🌿\n\n'
const long =
  '# 纸上笔记\n\nLinux smoke test\n' + (plain ? section.replace('##', 'xx') : section).repeat(14000)
const files = ['短稿.md', '长稿.md'].map((name) => join(home, name))
const data = ['# 早晨\n\nFolby', '\uFEFF' + long.replaceAll('\n', '\r\n')]
const report = {
  headings: plain ? 0 : 14000,
  units: long.length,
  bytes: Buffer.byteLength(data[1]),
  rounds: 0,
  settleSeconds: settle,
  checks: 0,
  samples: [],
  passed: false,
}
assert.equal(report.units, 1274025)
assert.equal(report.bytes, 1890039)
for (const [i, file] of files.entries()) await writeFile(file, data[i])
const start = performance.now()
let app
let originalRenderer
const until = (expression) => app.until(expression)
const verify = async (index) => {
  const disk = await readFile(files[index])
  assert(disk.equals(Buffer.from(data[index])), 'Byte mismatch at round ' + report.rounds)
  report.checks++
}
const sample = async (phase) => {
  const heap = await app.send('Runtime.getHeapUsage')
  const counters = await app.send('Memory.getDOMCounters')
  const group = processTree(app.child.pid)
  const renderers = group.filter((p) => p.Role === 'renderer')
  assert.equal(renderers.length, 1)
  originalRenderer ??= renderers[0].Id
  assert.equal(renderers[0].Id, originalRenderer)
  const row = {
    phase,
    rounds: report.rounds,
    elapsedSec: Math.round((performance.now() - start) / 1000),
    totalPrivateMiB: mib(group.reduce((a, p) => a + p.PrivateMemorySize64, 0)),
    rendererPrivateMiB: mib(renderers[0].PrivateMemorySize64),
    handles: group.reduce((a, p) => a + p.HandleCount, 0),
    jsUsedMiB: mib(heap.usedSize),
    ...counters,
  }
  report.samples.push(row)
  console.log(JSON.stringify(row))
}
try {
  app = await connectApp(...files)
  await until("document.querySelectorAll('.tab').length===2")
  await until("document.querySelector('.tab.current').textContent.includes('长稿')")
  await pause(600)
  await sample('open')
  for (let i = 0; i < length; i++) {
    if (i && i % 2 === 0) await app.key('e', 'KeyE', 69)
    await app.key('Tab', 'Tab', 9)
    const index = i % 2
    await until(
      "document.querySelector('.tab.current').textContent.includes('" + (index ? '长稿' : '短稿') + "')",
    )
    await app.key('End', 'End', 35)
    const inserted = '\n\n第 ' + (i + 1) + ' 次问候：你好！'
    await app.send('Input.insertText', { text: inserted })
    data[index] += index ? inserted.replaceAll('\n', '\r\n') : inserted
    await until("document.querySelector('#state').textContent==='未保存'")
    await app.key('s', 'KeyS', 83)
    await until("document.querySelector('#state').textContent==='已保存'")
    await verify(index)
    report.rounds++
    await pause(145)
    if ((i + 1) % 60 === 0 || i + 1 === length) await sample('edit')
  }
  await pause(settle * 1000)
  await sample('both idle')
  await app.key('w', 'KeyW', 87)
  await until(
    "document.querySelectorAll('.tab').length===1 && document.querySelector('.tab.current').textContent.includes('短稿')",
  )
  await pause(settle * 1000)
  await sample('short only')
  await verify(0)
  await verify(1)
  await app.evaluate("document.querySelector('.win-close').click()")
  await waitUntilExit(app.child)
  report.passed = true
} finally {
  app?.dispose()
  await writeFile(join(home, 'dense.json'), JSON.stringify(report, null, 2) + '\n')
}

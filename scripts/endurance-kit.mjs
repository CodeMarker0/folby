// Exercise a disposable release binary only. No OS-level keyboard or clipboard.
import { readFile, writeFile, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { home, results } from './desktop-test.mjs'
// Fixed rounds compare the same edits and end on the same tab across builds.
const rounds = Number(process.env.FOLBY_SOAK_ROUNDS || 0)
assert(Number.isSafeInteger(rounds) && rounds >= 0)
const interval = Math.max(1, Math.floor(rounds / 6))
export const switchTimes = []
export const continueRun = (round, minimum) =>
  rounds ? round < rounds : round < minimum || Date.now() - start < duration
export const sampleDue = (next) =>
  rounds ? results.rounds < rounds && results.rounds % interval === 0 : Date.now() > next
export function pauseBetween() {
  if (continueRun(results.rounds, 0))
    return pause(rounds ? delay : Math.min(delay, Math.max(0, duration - (Date.now() - start))))
}

const duration = Number(process.env.QIYE_SOAK_MINUTES || 1) * 60000
const delay = Number(process.env.QIYE_SOAK_PAUSE || 500)
assert(Number.isFinite(duration) && duration > 0 && delay >= 0)
const report = join(home, 'endurance.json')
const log = join(home, 'measurements.jsonl')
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
results.samples = []
results.verified = 0
results.compositions = 0
results.undos = 0
results.rounds = 0
results.started = new Date().toISOString()
const start = Date.now()
function summary(ms) {
  if (!ms.length) return {}
  const a = ms.slice().sort((x, y) => x - y)
  return {
    count: a.length,
    median: Math.round(a[Math.floor(a.length / 2)]),
    p95: Math.round(a[Math.ceil(a.length * 0.95) - 1]),
    max: Math.round(a.at(-1)),
  }
}
const saveTimes = [],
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
async function measure(cdp, label, pid) {
  const counters = await cdp.send('Memory.getDOMCounters')
  const heap = await cdp.send('Runtime.getHeapUsage')
  const rows = JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$ids=@(' +
          pid +
          ');$wv=Get-CimInstance Win32_Process -Filter "Name=\'msedgewebview2.exe\'";1..4|ForEach-Object{$ids+=@($wv|Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids }|Select-Object -ExpandProperty ProcessId)}; Get-Process | Where-Object {$_.Id -in $ids} | ForEach-Object{$p=$_;$cmd=($wv|Where-Object ProcessId -eq $p.Id).CommandLine;$role=if($cmd -match "--type=([a-z-]+)"){$Matches[1]}elseif($p.Name -in @("qiye","Folby")){"native"}else{"browser"};[pscustomobject]@{Role=$role;Name=$p.Name;Id=$p.Id;Handles=$p.HandleCount;PrivateMemorySize64=$p.PrivateMemorySize64;WorkingSet64=$p.WorkingSet64;CPU=$p.CPU}}|ConvertTo-Json -Compress',
      ],
      { windowsHide: true, encoding: 'utf8' },
    ),
  )
  assert(
    rows.some((row) => row.Role === 'renderer'),
    'Renderer missing from the process sample',
  )
  const sum = (k) => rows.reduce((total, row) => total + row[k], 0)
  const mib = (x) => Math.round(x / 104857.6) / 10
  const row = {
    label,
    elapsedSec: Math.round((Date.now() - start) / 1000),
    rounds: results.rounds,
    totalPrivateMiB: mib(sum('PrivateMemorySize64')),
    rustPrivateMiB: mib(rows.find((p) => p.Id === pid).PrivateMemorySize64),
    workingMiB: mib(sum('WorkingSet64')),
    cpuSec: Math.round(sum('CPU')),
    jsMiB: mib(heap.usedSize),
    backingMiB: mib(heap.backingStorageSize),
    ...counters,
    processes: rows.map((p) => ({
      role: p.Role,
      pid: p.Id,
      handles: p.Handles,
      privateMiB: mib(p.PrivateMemorySize64),
    })),
    heapCapacityMiB: mib(heap.totalSize),
  }
  results.samples.push(row)
  await appendFile(log, JSON.stringify(row) + '\n')
  console.log(JSON.stringify({ ...row, processes: undefined }))
  await writeFile(report, JSON.stringify(results, null, 2))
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

export { duration, delay, report, notes, start, summary, saveTimes, keyTimes, verify, measure, ime }

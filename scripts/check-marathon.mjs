// Recalculate a finished run from windows-marathon.mjs. With a second path,
// write a report without local strings, process IDs or navigation timestamps.
import { strict as assert } from 'node:assert'
import { readFile, writeFile } from 'node:fs/promises'

const [, , source, output] = process.argv
assert(source, 'Usage: node scripts/check-marathon.mjs <endurance.json> [output.json]')
const run = JSON.parse(await readFile(source, 'utf8'))
const { rounds, samples, verified, undos, compositions, saveMs, inputBatchMs } = run
assert.equal(run.passed, true)
assert.deepEqual(run.errors, [])
assert.equal(run.fixture.length, 6)
assert(Number.isInteger(rounds) && rounds >= 6)
const legacy = !('plannedMinutes' in run) && !samples[0].processes
if (legacy) {
  assert(!output, 'Legacy reports support offline checks only')
  assert(run.durationSec > 0)
} else assert(run.durationSec >= run.plannedMinutes * 60)
assert.equal(verified, rounds + run.fixture.length)
assert.equal(undos, Math.floor((rounds + 1) / 3))
assert.equal(compositions, rounds + Math.floor((rounds + 3) / 8))
if (run.imeTrace) {
  assert.equal(run.imeTrace.starts, compositions)
  assert.equal(run.imeTrace.ends, compositions)
  console.log('Window blur events during preedit', run.imeTrace.duringPreedit)
}
for (const timing of [saveMs, inputBatchMs]) {
  assert.equal(timing.count, rounds)
  assert(timing.median >= 0 && timing.median <= timing.p95 && timing.p95 <= timing.max)
}
assert.equal(samples[0].label, 'launch')
assert.equal(samples.at(-2).label, 'end')
assert.equal(samples.at(-1).label, 'explicit GC after test')
assert.equal(samples.at(-2).rounds, rounds)
assert.equal(samples.at(-1).rounds, rounds)
const instances = new Map()
const renderers = new Set()
for (const [i, row] of samples.entries()) {
  if (i) {
    assert(row.elapsedSec >= samples[i - 1].elapsedSec)
    assert(row.rounds >= samples[i - 1].rounds)
  }
  assert(row.elapsedSec <= run.durationSec)
  if (legacy) continue
  assert.equal(row.processes.filter((p) => p.role === 'native').length, 1)
  assert.equal(row.rustPrivateMiB, row.processes.find((p) => p.role === 'native').privateMiB)
  const total = row.processes.reduce((a, p) => a + p.privateMiB, 0)
  assert(Math.abs(total - row.totalPrivateMiB) < 0.051 * (row.processes.length + 1))
  for (const proc of row.processes) {
    if (proc.pid != null) {
      if (!instances.has(proc.pid)) instances.set(proc.pid, instances.size + 1)
      proc.instance = instances.get(proc.pid)
      delete proc.pid
    }
    if (proc.role === 'renderer' && proc.instance != null) renderers.add(proc.instance)
  }
}
const active = samples.filter((row) => ['writing', 'end'].includes(row.label))
const middle = (rows, field) => {
  const values = rows.map((row) => row[field]).sort((a, b) => a - b)
  const j = values.length >> 1
  return values.length % 2 ? values[j] : (values[j - 1] + values[j]) / 2
}
const measured = active.map((row) => ({
  ...row,
  handles: row.processes?.reduce((sum, p) => sum + p.handles, 0),
}))
console.log({ rounds, verified, undos, compositions, saveMs, inputBatchMs })
if (renderers.size) console.log('Distinct renderer instances sampled', renderers.size)
const interval = Math.min(3, active.length)
console.table(
  [
    'totalPrivateMiB',
    'rustPrivateMiB',
    'jsMiB',
    'nodes',
    'jsEventListeners',
    ...(legacy ? [] : ['handles']),
  ].map((field) => ({
    field,
    earlyMedian: middle(measured.slice(0, interval), field),
    lateMedian: middle(measured.slice(-interval), field),
    peakSample: Math.max(...measured.map((r) => r[field])),
    final: measured.at(-1)[field],
  })),
)
if (output) {
  assert.deepEqual(run.runs, [])
  assert.deepEqual(run.checks, [])
  const text = JSON.stringify(run, null, 2)
  assert(!/users|github|[a-z]:[\\/]|"pid"|"navigationStart"/i.test(text))
  await writeFile(output, text + '\n', { flag: 'wx' })
}

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const script = fileURLToPath(new URL('./windows-processes.ps1', import.meta.url))
export function processTree(pid) {
  return JSON.parse(
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-File', script, '-AppId', String(pid), '-AsJson'],
      { windowsHide: true, encoding: 'utf8' },
    ),
  )
}
export const mib = (bytes) => Math.round(bytes / 104857.6) / 10

export function summary(ms) {
  if (!ms.length) return {}
  const a = ms.slice().sort((x, y) => x - y)
  return {
    count: a.length,
    median: Math.round(a[Math.floor(a.length / 2)]),
    p95: Math.round(a[Math.ceil(a.length * 0.95) - 1]),
    max: Math.round(a.at(-1)),
  }
}

export function createSampler(home, results, report, start = Date.now()) {
  results.samples = []
  const log = join(home, 'measurements.jsonl')
  return async (app, label) => {
    const counters = await app.send('Memory.getDOMCounters')
    const heap = await app.send('Runtime.getHeapUsage')
    const rows = processTree(app.child.pid)
    if (!rows.some((row) => row.Role === 'renderer'))
      throw Error('Renderer missing from the process sample')
    const sum = (k) => rows.reduce((total, row) => total + row[k], 0)
    const row = {
      label,
      elapsedSec: Math.round((Date.now() - start) / 1000),
      rounds: results.rounds,
      totalPrivateMiB: mib(sum('PrivateMemorySize64')),
      rustPrivateMiB: mib(rows.find((p) => p.Role === 'native').PrivateMemorySize64),
      workingMiB: mib(sum('WorkingSet64')),
      cpuSec: Math.round(sum('CPU')),
      jsMiB: mib(heap.usedSize),
      backingMiB: mib(heap.backingStorageSize),
      ...counters,
      processes: rows.map((p) => ({
        role: p.Role,
        pid: p.Id,
        handles: p.HandleCount,
        privateMiB: mib(p.PrivateMemorySize64),
      })),
      heapCapacityMiB: mib(heap.totalSize),
    }
    results.samples.push(row)
    await appendFile(log, JSON.stringify(row) + '\n')
    console.log(JSON.stringify({ ...row, processes: undefined }))
    await writeFile(report, JSON.stringify(results, null, 2))
  }
}

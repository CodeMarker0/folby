// Native memory isolation. Use a single loopback CDP connection to our
// own disposable process, without starting Playwright's Network agent.
// Keep the writes identical between runs. Do not use application data.
import { home } from './desktop-test.mjs'
import { connectApp } from './raw-session.mjs'
import { execFileSync } from 'node:child_process'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { strict as assert } from 'node:assert'
const name = join(home, 'sample.md')
const seed =
  '# Test\n\n' +
  '在山与海之间，**松涛**从窗前掠过。In the afternoon, the river was calm.\n\n'.repeat(4600) +
  'done'
await writeFile(name, seed)

const { child, send, key, evaluate, dispose } = await connectApp(name)
const samples = []
const size = Buffer.byteLength(seed)
let count = 0
async function sample(phase) {
  await wait(400)
  await send('HeapProfiler.collectGarbage')
  const live = await send('Runtime.getHeapUsage')
  const mib = (v) => Math.round(v / 104857.6) / 10
  const pids = JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$ids=@(' +
          child.pid +
          ');$wv=Get-CimInstance Win32_Process -Filter "Name=\'msedgewebview2.exe\'";1..4 | ForEach-Object { $ids+=@($wv | Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids } | Select-Object -ExpandProperty ProcessId) };Get-Process -Id $ids -ErrorAction SilentlyContinue|ForEach-Object{$p=$_;$cmd=($wv|Where-Object ProcessId -eq $p.Id).CommandLine;[pscustomobject]@{renderer=[bool]($cmd -match "--type=renderer");private=$p.PrivateMemorySize64}}|ConvertTo-Json -Compress',
      ],
      { windowsHide: true, encoding: 'utf8' },
    ),
  )
  const result = {
    phase,
    count,
    size,
    jsMiB: mib(live.usedSize),
    rendererMiB: mib(pids.find((p) => p.renderer).private),
    totalMiB: mib(pids.reduce((sum, p) => sum + p.private, 0)),
  }
  console.log(JSON.stringify(result))
  samples.push(result)
  await writeFile(join(home, 'ipc.json'), JSON.stringify(samples, null, 2))
}

try {
  assert((await evaluate('document.title')).includes('sample.md'))
  await evaluate("document.querySelector('.cm-content').focus()")
  await key('End', 'End', 35)
  await sample('start')
  const chunk = Number(process.env.FOLBY_IPC_COUNT || 60)
  assert(Number.isInteger(chunk) && chunk > 0 && chunk <= 500)
  for (const phase of ['without-network-agent', 'with-network-agent', 'after-disable']) {
    if (phase === 'with-network-agent') await send('Network.enable')
    if (phase === 'after-disable') await send('Network.disable')
    for (let block = 0; block < 3; block++) {
      for (let i = 0; i < chunk; i++) {
        await send('Input.insertText', { text: '松' })
        await key('s', 'KeyS', 83)
        for (let j = 0; j < 400; j++) {
          if (await evaluate("document.querySelector('#state').textContent==='已保存'")) break
          await wait(20)
        }
        count++
        assert(
          (await readFile(name, 'utf8')) === seed + '松'.repeat(count),
          'Incorrect disk contents after save ' + count,
        )
      }
      await sample(phase)
    }
  }
  await evaluate("document.querySelector('.win-close').click()")
  for (let i = 0; i < 100 && child.exitCode === null; i++) await wait(100)
  assert.equal(child.exitCode, 0)
} finally {
  dispose()
}

// Run in a disposable WebView2 process with no user documents. Compare
// repeated view changes with real edits. Explicit garbage collections are
// diagnostic checkpoints and should never be used as idle launch figures.
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { expect } from '@playwright/test'
import { home, launch, button, waitUntilExit, results, invoke } from './desktop-test.mjs'

const labels = ['tiny', 'medium', 'long']
const counts = [4, 512, 4600]
const files = labels.map((name) => join(home, name + '.md'))
const base = '在山与海之间，**松涛**从窗前掠过。In the afternoon, the river was calm.\n\n'
const text = counts.map((count, i) => '# ' + labels[i] + '\n\n' + base.repeat(count) + 'done')
for (const [i, path] of files.entries()) await writeFile(path, text[i])
let proc, cdp
results.timeline = []
async function checkpoint(phase, collect = true) {
  await wait(900)
  if (collect) await cdp.send('HeapProfiler.collectGarbage')
  const heap = await cdp.send('Runtime.getHeapUsage')
  const dom = await cdp.send('Memory.getDOMCounters')
  const info = JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$ids=@(' +
          proc.child.pid +
          ');$wv=Get-CimInstance Win32_Process -Filter "Name=\'msedgewebview2.exe\'";1..4 | ForEach-Object { $ids+=@($wv | Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids } | Select-Object -ExpandProperty ProcessId) };Get-Process -Id $ids -ErrorAction SilentlyContinue|ForEach-Object{$p=$_;$cmd=($wv|Where-Object ProcessId -eq $p.Id).CommandLine;$role=if($cmd -match "--type=([a-z-]+)"){$Matches[1]}elseif($p.Name -in @("qiye","Folby")){"native"}else{"browser"};[pscustomobject]@{role=$role;pid=$p.Id;handles=$p.HandleCount;bytes=$p.PrivateMemorySize64;cpu=$p.CPU}}|ConvertTo-Json -Compress',
      ],
      { windowsHide: true, encoding: 'utf8' },
    ),
  )
  const mib = (n) => Math.round(n / 104857.6) / 10
  const row = {
    phase,
    sec: Math.round((performance.now() - began) / 1000),
    total: mib(info.reduce((n, p) => n + p.bytes, 0)),
    renderer: mib(info.find((p) => p.role === 'renderer').bytes),
    js: mib(heap.usedSize),
    capacity: mib(heap.totalSize),
    ...dom,
  }
  console.log(JSON.stringify(row))
  results.timeline.push({ ...row, processes: info })
  await writeFile(join(home, 'memory.json'), JSON.stringify(results, null, 2))
}
const began = performance.now()
const turns = Number(process.env.QIYE_MEMORY_TURNS || 60)
assert(turns > 0 && turns < 1501)
try {
  proc = await launch(...files)
  const { page, child } = proc
  cdp = await page.context().newCDPSession(page)
  await expect(page.locator('.tab')).toHaveCount(3)
  for (let n = 0; n < 3; n++) {
    await page.keyboard.press('Control+Tab')
    await expect(page.locator('.tab.current')).toContainText(labels[n])
  }
  await checkpoint('initial')
  for (const phase of ['mode', 'tab', 'edit', 'save']) {
    for (let block = 0; block < 3; block++) {
      const count = phase === 'tab' ? Math.ceil(turns / 3) * 3 : turns
      if (phase === 'mode' || phase === 'tab') {
        await page.evaluate(
          async ({ count, phase }) => {
            for (let n = 0; n < count; n++) {
              window.dispatchEvent(
                new KeyboardEvent('keydown', {
                  key: phase === 'mode' ? 'e' : 'Tab',
                  ctrlKey: true,
                  cancelable: true,
                }),
              )
              await new Promise((r) => requestAnimationFrame(r))
            }
          },
          { count, phase },
        )
      } else if (phase === 'edit') {
        await page.locator('.cm-content').focus()
        await page.keyboard.press('Control+End')
        for (let n = 0; n < count; n++) {
          await page.keyboard.insertText('字')
          await page.keyboard.press('Backspace')
        }
      } else {
        for (let n = 0; n < count; n++) {
          await page.keyboard.insertText('甲')
          await page.keyboard.press('Control+s')
          await expect(page.locator('#state')).toHaveText('已保存', { timeout: 15000 })
        }
        text[2] += '甲'.repeat(count)
        assert.equal(await readFile(files[2], 'utf8'), text[2])
      }
      await expect(page.locator('.tab.current')).toContainText(labels[2])
      await checkpoint(phase + ' ' + (block + 1) * count)
    }
  }
  await invoke(page, 'webview_idle', { idle: true })
  await wait(8000)
  await checkpoint('low target', false)
  await invoke(page, 'webview_idle', { idle: false })
  assert.deepEqual(results.errors, [])
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  results.passed = true
} finally {
  if (proc?.child.exitCode === null) proc.child.kill()
  await writeFile(join(home, 'memory.json'), JSON.stringify(results, null, 2))
}

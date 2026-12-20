import { spawn, execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { readFile, writeFile, stat } from 'node:fs/promises'
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'
import {
  home,
  exe,
  root,
  documentPath,
  results,
  record,
  launch,
  waitUntilExit,
  invoke,
  button,
} from './desktop-test.mjs'
let proc
try {
  proc = await launch()
  let { page, child } = proc
  await expect(page.locator('.tab.current')).toContainText('湖上清晨')
  await expect(page.locator('.qy-image img')).toBeVisible()
  await page.waitForFunction(() => document.querySelector('.qy-image img').naturalWidth > 0)
  await wait(400)
  await page.screenshot({ path: join(home, 'light.png') })
  record('WebView2, starter images, relative UTF-8 paths')
  if (process.env.QIYE_TEST_EXPORT) {
    const htmlPath = join(home, '实际导出.html')
    await button(page, '导出').click()
    await page.getByRole('menuitem', { name: '导出 HTML' }).click()
    await wait(1500)
    console.log(
      'export notifications',
      await page
        .locator('#notifications')
        .innerText({ timeout: 2000 })
        .catch(() => '-'),
    )
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-File',
        resolve('scripts/test-save-dialog.ps1'),
        '-AppProcess',
        String(child.pid),
        '-FileName',
        htmlPath,
      ],
      { windowsHide: true, timeout: 18000, stdio: 'inherit' },
    )
    for (let i = 0; i < 80; i++) {
      if (await stat(htmlPath).catch(() => null)) break
      await wait(100)
    }
    const standalone = await readFile(htmlPath, 'utf8')
    assert(
      standalone.includes('<article') &&
        standalone.includes('data:image/webp;base64,') &&
        standalone.includes('湖上清晨'),
    )
    record('Native export picker and offline HTML with image')
  }

  const status = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      '$ids=@(' +
        child.pid +
        ");$all=Get-CimInstance Win32_Process -Filter \u0022Name='msedgewebview2.exe'\u0022;1..4 | ForEach-Object { $ids+=@($all | Where-Object {$_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids} | Select-Object -ExpandProperty ProcessId) }; Get-Process -Id $ids -ErrorAction SilentlyContinue | Select-Object Name,Id,WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress",
    ],
    { windowsHide: true, encoding: 'utf8' },
  )
  results.memory = JSON.parse(status)
  console.log('Processes', JSON.stringify(results.memory))
  await button(page, '切换主题').click()
  await wait(300)
  await page.screenshot({ path: join(home, 'dark.png') })
  await button(page, '切换主题').click()
  if (process.env.QIYE_TEST_EXPORT) {
    const newPath = join(home, '中文 文件.md')
    await page.keyboard.press('Control+n')
    await page.keyboard.insertText('# 今天写Rust代码,明天读书。')
    await page.keyboard.press('Control+Shift+l')
    await button(page, '应用所选修改').click()
    await page.keyboard.press('Control+s')
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-File',
        resolve('scripts/test-save-dialog.ps1'),
        '-AppProcess',
        String(child.pid),
        '-FileName',
        newPath,
      ],
      { windowsHide: true, timeout: 16500, stdio: 'inherit' },
    )
    await expect(page.locator('.tab.current')).toContainText('中文 文件.md')
    await expect(page.locator('#state')).toHaveText('已保存')
    assert.equal(await readFile(newPath, 'utf8'), '# 今天写 Rust 代码，明天读书。')
    await page.keyboard.press('Control+w')
    await expect(page.locator('.tab')).toHaveCount(1)
    record('New Markdown, previewed Chinese typography and native save dialog')
    await page.keyboard.press('Control+Shift+f')
    await page.getByRole('textbox', { name: '全文搜索' }).fill('小王子')
    await page.locator('.folder-search mark').first().click()
    await expect(page.locator('.tab.current')).toContainText('阅读清单.md')
    await expect(page.locator('.stat-text')).toContainText('选中 3 字')
    await page.keyboard.press('Control+w')
    await expect(page.locator('.tab')).toHaveCount(1)
    record('Rust workspace search and in-document selection')
  }
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText(' 数字校验 5237')
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  assert((await readFile(documentPath, 'utf8')).includes('5237'))
  const versions = await invoke(page, 'list_history', { path: documentPath })
  assert(versions.length >= 1)
  assert(
    !(await invoke(page, 'read_history', { path: documentPath, id: versions[0].id })).includes('5237'),
  )
  record('Ctrl+S, disk readback, version history')
  await page.keyboard.insertText(' 草稿 789')
  await writeFile(documentPath, '外部版本 3489\n')
  await page.keyboard.press('Control+s')
  await expect(page.locator('dialog')).toContainText('磁盘上的文件已变化')
  await button(page, '取消').click()
  assert.equal(await readFile(documentPath, 'utf8'), '外部版本 3489\n')
  record('External conflict cancelled, original disk bytes intact')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('你好，未命名的恢复草稿')
  await wait(1850)
  assert((await invoke(page, 'list_drafts')).length >= 2)
  child.kill()
  await waitUntilExit(child)
  await wait(850)
  proc = await launch()
  ;({ page, child } = proc)
  await expect(page.locator('.tab')).toHaveCount(2)
  await page.locator('.tab').filter({ hasText: '未命名' }).click()
  await expect(page.locator('.cm-content')).toContainText('未命名的恢复草稿')
  await expect(page.locator('#warning')).toContainText('恢复')
  record('Process termination, recovery of unsaved and conflicted files')
  await button(page, '关闭窗口').click()
  await expect(page.locator('dialog')).toBeVisible()
  await button(page, '取消').click()
  await button(page, '关闭窗口').click()
  await button(page, '不保存').click()
  await button(page, '不保存').click()
  await waitUntilExit(child)
  record('Native close cancellation and explicit discards')
  const fromShell = join(home, '打开 测试.md')
  await writeFile(fromShell, '\ufeff# 中文测试\r\n\r\nUTF-8 和 CRLF\r\n')
  proc = await launch(fromShell)
  ;({ page, child } = proc)
  await expect(page.locator('.tab.current')).toContainText('打开 测试.md')
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('附录')
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  assert((await readFile(fromShell, 'utf8')).startsWith('\ufeff# 中文测试\r\n\r\nUTF-8 和 CRLF\r\n'))
  const second = spawn(exe, [join(root, '语法速查.md')], { windowsHide: true })
  await waitUntilExit(second)
  await expect(page.locator('.tab.current')).toContainText('语法速查.md')
  record('Shell path, BOM, CRLF and forwarding a second launch')
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  if (process.env.QIYE_TEST_BENCH) {
    const longPath = join(home, '压力测试.md')
    const source = Array.from(
      { length: 400 },
      (_, i) =>
        '# 第 ' + i + ' 节\n\n' + '栖页以纯文本保存文稿。Keep writing **Markdown**.\n\n'.repeat(50),
    ).join('')
    await writeFile(longPath, source)
    proc = await launch(longPath)
    ;({ page, child } = proc)
    await expect(page.locator('.tab.current')).toContainText('压力测试.md')
    await page.locator('.cm-content').click({ position: { x: 220, y: 155 } })
    await page.keyboard.press('Control+End')
    await wait(500)
    const durations = []
    for (let i = 0; i < 45; i++) {
      const before = performance.now()
      await page.keyboard.insertText('试')
      if (i >= 5) durations.push(performance.now() - before)
      await wait(26)
    }
    durations.sort((a, b) => a - b)
    const start = Date.now()
    await page.keyboard.press('Control+s')
    await expect(page.locator('#state')).toHaveText('已保存')
    const saveMs = Date.now() - start
    const result = await readFile(longPath, 'utf8')
    assert.equal(result.slice(-45), '试'.repeat(45))
    assert.equal(result.length, source.length + 45)
    results.benchmark = {
      utf16: source.length,
      bytes: Buffer.byteLength(source),
      n: durations.length,
      median: durations[19],
      p95: durations[37],
      max: durations[39],
      saveMs,
    }
    console.log('Benchmark including CDP roundtrip', JSON.stringify(results.benchmark))
    await button(page, '关闭窗口').click()
    await waitUntilExit(child)
  }
  if (process.env.QIYE_TEST_EXPORT) {
    proc = await launch(join(root, '语法速查.md'))
    await wait(900)
    const printing = proc.page.keyboard.press('Control+Alt+p').catch(() => {})
    let rendered = false
    for (let i = 0; i < 85 && !rendered; i++) {
      await wait(150)
      const targets = await (await fetch(proc.origin + '/json/list')).json()
      rendered = targets.some(
        (t) => t.url.startsWith('chrome-untrusted://print/') && t.url.endsWith('/print.pdf'),
      )
    }
    assert(rendered, 'Missing PDF preview target')
    record('WebView2 print dialog with rendered PDF preview, no print job submitted')
    proc.child.kill()
    await waitUntilExit(proc.child)
    await Promise.race([printing, wait(1500)])
  }
  assert.deepEqual(results.errors, [])
} finally {
  if (proc?.child.exitCode === null) proc.child.kill()
  await writeFile(join(home, 'report.json'), JSON.stringify(results, null, 2))
}

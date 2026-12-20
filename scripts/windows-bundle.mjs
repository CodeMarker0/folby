import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'
import {
  home,
  root,
  documentPath,
  results,
  record,
  launch,
  button,
  waitUntilExit,
  invoke,
} from './desktop-test.mjs'

const data = join(home, 'QiyeData')
let running
try {
  await mkdir(data, { recursive: true })
  await writeFile(join(data, 'settings.json'), JSON.stringify({ language: 'zh-CN' }))
  running = await launch()
  const { page, child } = running
  const before = await readFile(documentPath, 'utf8')
  const output = join(home, '带图文稿.zip')
  await page.keyboard.press('Control+Shift+j')
  await expect(page.locator('.audit-clear')).toBeVisible({ timeout: 15000 })
  await button(page, '连图打包').click()
  await expect(page.locator('.audit-file')).toHaveCount(2)
  await page.screenshot({ path: join(home, 'manifest.png') })
  await button(page, '保存 ZIP').click()
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-File',
      resolve('scripts/test-save-dialog.ps1'),
      '-AppProcess',
      String(child.pid),
      '-FileName',
      output,
    ],
    { windowsHide: true, timeout: 20000, stdio: 'inherit' },
  )
  await expect
    .poll(
      () =>
        stat(output)
          .then((s) => s.size)
          .catch(() => 0),
      { timeout: 15000 },
    )
    .toBeGreaterThan(0)
  await expect(page.locator('dialog.preflight')).toHaveCount(0)
  assert.equal(await readFile(documentPath, 'utf8'), before)
  // Independent ZIP reader. Check the exact manifest before extracting.
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; $a=[IO.Compression.ZipFile]::OpenRead($env:TEST_ZIP);try{if($a.Entries.Count -ne 2 -or $null -eq $a.GetEntry("article.md") -or $null -eq $a.GetEntry("assets/image-001.webp")){throw "Unexpected archive paths"};[IO.Compression.ZipFileExtensions]::ExtractToDirectory($a, $env:TEST_DEST)} finally {$a.Dispose()}',
    ],
    { windowsHide: true, env: { ...process.env, TEST_ZIP: output, TEST_DEST: join(home, 'extracted') } },
  )
  const article = join(home, 'extracted', 'article.md')
  assert.equal(
    await readFile(article, 'utf8'),
    before.replaceAll('插图/湖上.webp', 'assets/image-001.webp').replaceAll('\r\n', '\n'),
  )
  assert.deepEqual(
    await readFile(join(home, 'extracted', 'assets', 'image-001.webp')),
    await readFile(join(root, '插图', '湖上.webp')),
  )
  record(
    'Native ZIP save dialog, original untouched and independent .NET extraction with exact text and picture',
  )
  const img =
    'data:image/webp;base64,' + (await readFile(join(root, '插图', '湖上.webp'))).toString('base64')
  assert.equal(await invoke(page, 'validate_image_data', { dataUrl: img }), true)
  assert.equal(
    await invoke(page, 'validate_image_data', { dataUrl: 'data:image/png;base64,PGh0bWw+' }),
    false,
  )
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('![内嵌](' + img + ')\n\n正文')
  await expect(page.locator('.qy-image img')).toBeVisible({ timeout: 12000 })
  await page.keyboard.press('Control+w')
  await button(page, '不保存').click()
  // The dialog closes before the filesystem has removed the recovery draft.
  // Keyboard commands are intentionally blocked until that operation ends.
  await expect(page.locator('.tab')).toHaveCount(1)
  await expect(page.locator('#workspace')).not.toHaveAttribute('inert')
  record('Valid embedded raster rendered in the editor and malformed data was rejected')
  await page.keyboard.press('Control+n')
  await expect(page.locator('.tab.current')).toContainText('未命名')
  await page.keyboard.insertText(
    [
      '# 读书笔记',
      '',
      '### 缺少二级标题',
      '',
      '[失效锚点](#missing)',
      '',
      '![x](gone.jpg)',
      '',
      '~~~mermaid',
      'flowchart LR',
      'A-->',
      '~~~',
      '',
      '![](https://cdn.example.com/a.jpg)',
      '',
    ].join('\n'),
  )
  await page.keyboard.press('Control+Shift+j')
  await expect(page.locator('.audit-list')).toContainText('图表无法渲染', { timeout: 15000 })
  await expect(page.locator('.audit-list')).toContainText('找不到对应标题')
  await page.screenshot({ path: join(home, 'issues.png') })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+w')
  await button(page, '不保存').click()
  await expect(page.locator('.tab')).toHaveCount(1)
  await expect(page.locator('#workspace')).not.toHaveAttribute('inert')
  record('Offline review reports invalid Mermaid syntax, missing anchors and offline pictures')
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  running = await launch(article)
  await expect(running.page.locator('.tab.current')).toContainText('article.md')
  await expect(running.page.locator('.qy-image img')).toBeVisible()
  await running.page.waitForFunction(() => document.querySelector('.qy-image img').naturalWidth > 0)
  await button(running.page, '关闭窗口').click()
  await waitUntilExit(running.child)
  record('Extracted Markdown opens from a new folder with a working relative image')
  assert.deepEqual(results.errors, [])
  results.passed = true
} catch (e) {
  console.error(e)
  await running?.page
    ?.screenshot({ path: join(home, 'bundle-failure.png'), timeout: 3000 })
    .catch(() => {})
  process.exitCode = 1
} finally {
  if (running?.child.exitCode === null) running.child.kill()
  await writeFile(join(home, 'bundle.json'), JSON.stringify(results, null, 2))
}

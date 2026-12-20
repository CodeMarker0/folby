// Exercise the real WebView2 PDF path on a disposable desktop build.
// pypdf is a test-only dependency. The dialog automation targets just this PID.
import { execFileSync } from 'node:child_process'
import { writeFile, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { home, launch, waitUntilExit, results, button } from './desktop-test.mjs'

const source = join(home, 'Morning Lake.md')
const output = join(home, '导出 验证.pdf')
const title = '春日手记 First chapter'
const manuscript = [
  '# 春日手记 **First chapter**',
  'A clean PDF without browser headers.',
  '```rust\nfn main() {}\n```',
  '| 主题 | 地点 |\n| --- | --- |\n| 春 | 杭州 |',
  ...Array.from(
    { length: 95 },
    (_, i) => 'paragraph-' + String(i).padStart(3, '0') + ' 春日的云停在湖面。',
  ),
  'FINAL-TEXT-OK',
].join('\n\n')
await writeFile(source, manuscript)
const { page, child } = await launch(source)
try {
  const dialog = (cancel) =>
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
        '-ExpectedName',
        title + '.pdf',
        ...(cancel ? ['-Cancel'] : []),
      ],
      { windowsHide: true, timeout: 16000 },
    )
  await page.keyboard.press('Control+Alt+p')
  await expect(page.locator('#folby-pdf')).toHaveCount(1)
  dialog(true)
  await expect(page.locator('#folby-pdf')).toHaveCount(0)
  await assert.rejects(stat(output), { code: 'ENOENT' })
  await button(page, '导出').click()
  await page.getByRole('menuitem', { name: /导出 PDF/ }).click()
  await expect(page.locator('#folby-pdf')).toHaveCount(1)
  dialog(false)
  await expect
    .poll(
      () =>
        stat(output).then(
          (s) => s.size,
          () => 0,
        ),
      { timeout: 30000 },
    )
    .toBeGreaterThan(1000)
  await expect(page.locator('#folby-pdf')).toHaveCount(0)
  const check = String.raw`
import sys,re
from pypdf import PdfReader
pdf=PdfReader(sys.argv[1])
assert len(pdf.pages)>=3
text='\n'.join(p.extract_text() for p in pdf.pages)
assert 'FINAL-TEXT-OK' in text
assert len(set(re.findall('paragraph-[0-9]{3}',text))) == 95
assert all(s not in text for s in ('tauri.localhost', 'Morning Lake.md', 'Folby', 'http://', 'https://'))
assert not re.search(r'\d{1,2}/\d{1,2}/\d{2,4},? \d{1,2}:\d\d',text)
print('Verified',len(pdf.pages),'PDF pages and 95 paragraphs without browser headers or footers')
`
  execFileSync('python', ['-c', check, output], { windowsHide: true, stdio: 'inherit' })
  assert.equal(await readFile(source, 'utf8'), manuscript)
  await expect(page).toHaveTitle(/Morning Lake/)
  await button(page, '关闭窗口').click()
  await waitUntilExit(child)
  assert.deepEqual(results.errors, [])
} finally {
  if (child.exitCode === null) child.kill()
}

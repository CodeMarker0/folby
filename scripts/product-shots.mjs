// Only sample manuscripts in a disposable profile. Wait for image decoding,
// transient notifications and focus rings before capturing WebView2 itself.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { home, documentPath, launch, results, button, waitUntilExit } from './desktop-test.mjs'
let proc
const out = join(home, 'screenshots')
await mkdir(out)
try {
  proc = await launch()
  const { page, child } = proc
  const saved = await readFile(documentPath, 'utf8')
  const click = async (name) => button(page, name).click()
  const snap = async (name) => {
    await page.mouse.move(2, 2)
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 8500 })
    await wait(450)
    const report = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      theme: document.documentElement.dataset.theme,
      width: innerWidth,
      height: innerHeight,
      title: document.title,
      overflow: ['#status', '#titlebar', '#toolbar', '.dialog-content', '.buttons'].filter((s) => {
        const item = document.querySelector(s)
        return item && item.offsetWidth && item.scrollWidth > item.clientWidth + 2
      }),
    }))
    assert.equal(report.overflow.length, 0, name + ' overflow ' + report.overflow.join(','))
    await page.screenshot({ path: join(out, name + '.png'), caret: 'hide' })
    results.checks.push({ name, ...report })
  }
  const readyImage = () =>
    page.waitForFunction(() => document.querySelector('.qy-image img')?.naturalWidth > 0)
  await readyImage()
  await snap('windows-light')
  await click('切换主题')
  await snap('windows-dark')
  await click('切换主题')
  await page.keyboard.press('Control+Shift+j')
  await expect(page.locator('.audit-clear')).toBeVisible()
  await click('连图打包')
  await expect(page.locator('.audit-file')).toHaveCount(2)
  await snap('windows-bundle')
  await page.keyboard.press('Escape')
  const replace = async (text) => {
    await page.locator('.cm-content').focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(text)
    await page.keyboard.press('Control+Home')
  }
  const edited = saved
    .replace('天还没亮，渡口已经有人了。', '我们抵达渡口时，天边还没有一丝光。')
    .replace('水珠从桨尖落下。', '水珠落在船舷。')
    .replace('一枚松果', '一枚还带着露水的松果')
  await replace(edited)
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  await page.locator('.app-menu').click()
  await page.getByRole('menuitem', { name: '版本历史', exact: true }).click()
  await expect(page.locator('.revision-card')).toHaveCount(3)
  await page.locator('.revision-card input').first().check()
  await snap('windows-revisions')
  await page.keyboard.press('Escape')
  await replace(
    saved +
      '\n\n## 旅行相册\n\n![湖心的倒影](assets/morning.jpg)\n\n[去看相册](#沿途影像)\n\n![](https://images.example.com/lake.webp)\n\n',
  )
  await page.keyboard.press('Control+Shift+j')
  await expect(page.locator('.audit-list')).toContainText('morning.jpg')
  await page.locator('.audit-tabs button').first().click()
  await snap('windows-preflight')
  await page.keyboard.press('Escape')
  await page.keyboard.press('F1')
  await expect(page.locator('.tab.current')).toContainText('写作指南.md')
  await page.locator('.outline-item').filter({ hasText: '绘制流程图' }).click()
  await expect(page.locator('.qy-diagram[data-status=ready]')).toBeVisible({ timeout: 15000 })
  await page
    .locator('.cm-line')
    .filter({ hasText: '中文排版检查' })
    .first()
    .evaluate((node) => {
      const viewport = node.closest('.cm-scroller')
      viewport.scrollBy(0, node.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 14)
    })
  await snap('windows-diagram')
  await page.keyboard.press('Control+w')
  await page.keyboard.press('Control+w')
  await click('不保存')
  assert.deepEqual(results.errors, [])
  await click('关闭窗口')
  await waitUntilExit(child)
} finally {
  if (proc?.child.exitCode === null) proc.child.kill()
  await writeFile(join(home, 'shots.json'), JSON.stringify(results, null, 2))
  console.log(out)
}

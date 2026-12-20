// Capture every translated shell at a normal and minimum viewport.
// Layout errors include unintended clipping of controls inside dialogs.
import { chromium } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
const out = resolve(process.argv[2] || '.dev/locales')
const host = process.env.FOLBY_URL || 'http://127.0.0.1:15298/'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome' })
const tags = Object.keys(JSON.parse(await readFile('src-tauri/languages.json', 'utf8')))
const extra = await Promise.all(
  tags.map(async (tag) => {
    const dict = JSON.parse(await readFile('src-tauri/locales/' + tag + '.json', 'utf8'))
    return [tag, dict['版本历史']]
  }),
)
const warnings = []
const errors = []
try {
  for (const [locale, history] of [
    ['en-GB', 'Version history'],
    ['ja-JP', 'バージョン履歴'],
    ['zh-CN', '版本历史'],
    ...extra,
  ]) {
    const page = await browser.newPage({ locale, viewport: { width: 1220, height: 812 } })
    page.on('pageerror', (e) => errors.push(String(e)))
    page.setDefaultTimeout(9000)
    const shot = async (name) => {
      await page.mouse.move(2, 2)
      await page.waitForTimeout(200)
      const problems = await page.evaluate(() => {
        const warnings = []
        for (const n of document.querySelectorAll(
          '#navigation,#status,#titlebar,#toolbar,#sidebar .section-title,.prefs-nav,.prefs-page,dialog,dialog .buttons,dialog .dialog-head,dialog .setting-row,.audit-footer,.revision-toolbar,.revision-line small,button,.menu .option',
        )) {
          if (
            !n.offsetWidth ||
            n.closest('.cm-editor,.side-scroll,.tree-node,.tab,.timeline,.audit-list')
          )
            continue
          if (
            n.scrollWidth > n.clientWidth + 3 ||
            (n.matches('.revision-line small') &&
              n.clientHeight > parseFloat(getComputedStyle(n).lineHeight) + 1) ||
            (n.scrollHeight > n.clientHeight + 3 && n.matches('button,.option'))
          ) {
            warnings.push([
              n.tagName,
              n.className,
              n.getAttribute('aria-label') || n.textContent.slice(0, 30),
              n.scrollWidth - n.clientWidth,
              n.scrollHeight - n.clientHeight,
            ])
          }
        }
        return warnings
      })
      if (problems.length) warnings.push({ name, locale, problems })
      await page.screenshot({ path: join(out, locale + '-' + name + '.png') })
    }
    await page.goto(host)
    await page.waitForSelector('html[data-ready]')
    await page.waitForFunction(() => document.querySelector('.qy-image img')?.naturalWidth > 0)
    await shot('light')
    await page.keyboard.press('Control+Shift+j')
    await page.waitForSelector('.audit-list')
    await shot('check')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+,')
    await shot('settings')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+e')
    await page.locator('.cm-content').focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(
      '# 窗外的湖 · Morning Lake\n\n水面像一张展开的信纸。\n\n远山渐渐亮起来。\n\nWe took the last ferry across the lake.',
    )
    await page.keyboard.press('Control+s')
    await page.waitForFunction(() => !document.title.startsWith('●'))
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(
      '# 湖上清晨 · Morning Lake\n\n水面像一张揉皱的信纸。\n\n远山渐渐亮起来。\n\nWe took the first ferry across the lake.',
    )
    await page.locator('.app-menu').click()
    await page.getByRole('menuitem', { name: history, exact: true }).click()
    await page.locator('.timeline button').last().click()
    await page.waitForSelector('.revision-card')
    await page.locator('.revision-card input').first().check()
    await shot('revisions')
    await page.setViewportSize({ width: 660, height: 460 })
    await shot('revisions-small')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+Shift+j')
    await page.waitForSelector('.audit-list')
    await shot('check-small')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+,')
    for (const [i, tab] of (await page.locator('.prefs-nav button').all()).entries()) {
      await tab.click()
      if (i === 4) await page.locator('.image-preferences select').selectOption('multipart')
      await shot('preferences-' + i)
    }
    await page.keyboard.press('Escape')
    await page.locator('.app-menu').click()
    await shot('menu-small')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+w')
    await shot('dirty-small')
    await page.close()
  }
} finally {
  await browser.close()
  await writeFile(join(out, 'review.json'), JSON.stringify({ errors, warnings }, null, 2))
  console.log('Layout review', JSON.stringify({ errors, warnings: warnings.length }))
}

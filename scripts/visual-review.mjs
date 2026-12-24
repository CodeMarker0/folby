// Capture only the app's bundled sample documents at repeatable viewport sizes.
// Run alongside npm run dev. Capture desktop screenshots with scripts/product-shots.mjs.
import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const folder = resolve(process.argv[2] || '.dev/design')
await mkdir(folder, { recursive: true })
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome' })
const page = await browser.newPage({
  locale: 'zh-CN',
  viewport: { width: 1232, height: 812 },
  deviceScaleFactor: Number(process.env.FOLBY_DPI || 1),
})
const errors = [],
  shots = []
page.on('pageerror', (error) => errors.push(String(error)))
page.on('console', (event) => {
  if (event.type() === 'error') errors.push(event.text().slice(0, 200))
})
page.setDefaultTimeout(7500)
async function snap(name) {
  await wait(350)
  const info = await page.evaluate(() => {
    const bounds = [
      '#brand',
      '#navigation',
      '#titlebar',
      '#toolbar',
      '#status',
      'dialog[open]',
      '.dialog-head',
      '.buttons',
    ]
    const overflow = bounds.filter((s) => {
      const el = document.querySelector(s)
      return el && el.scrollWidth - el.clientWidth > 2
    })
    const rects = [...document.querySelectorAll('button:not([hidden]),div.tab,input:not([hidden])')]
      .filter((n) => !!n.offsetWidth && !n.closest('.cm-editor,.side-scroll,#tabs,dialog,.popover'))
      .map((n) => n.getBoundingClientRect())
    const cut = rects.filter(
      (b) => b.left < 0 || b.right > innerWidth + 1 || b.top < 0 || b.bottom > innerHeight + 1,
    ).length
    return { name: document.title, width: innerWidth, height: innerHeight, overflow, cut }
  })
  console.log(name, JSON.stringify(info))
  shots.push({ name, ...info })
  await page.mouse.move(1, 1)
  await page.screenshot({ path: join(folder, name + '.png') })
}
const btn = (name) => page.getByRole('button', { name, exact: true })
try {
  await page.goto('http://127.0.0.1:15298/')
  await page.waitForSelector('html[data-ready]')
  await page.waitForFunction(() => document.querySelector('.qy-image img')?.naturalWidth > 0)
  await snap('light')
  await page.keyboard.press('Control+,')
  await snap('settings')
  await btn('暖纸').click()
  await page.keyboard.press('Escape')
  await snap('paper')
  await page.keyboard.press('Control+Shift+p')
  await snap('command')
  await page.keyboard.press('Escape')
  await btn('切换主题').click()
  await snap('dark')
  await page.locator('.tree-node').filter({ hasText: '语法速查' }).click()
  await page.waitForSelector('.tab.current:has-text("语法速查")')
  await page.keyboard.press('Control+h')
  await page.waitForSelector('.qy-find')
  await snap('replace')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+e')
  await snap('source')
  await page.keyboard.press('Control+e')
  await btn('切换主题').click()
  await page.keyboard.press('F8')
  await snap('focus')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+n')
  await snap('blank')
  await page.keyboard.type('/')
  await snap('slash')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('使用Rust写作,有3个需要检查的标点。。')
  await page.keyboard.press('Control+Shift+l')
  await snap('proof')
  await page.keyboard.press('Escape')
  for (const width of [1440, 1024, 908, 800, 720, 660]) {
    await page.setViewportSize({ width, height: Math.max(460, Math.round(width * 0.617)) })
    await snap('width-' + width)
  }
  await btn('更多操作').click()
  await snap('menu-small')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+,')
  await snap('settings-small')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+w')
  await snap('confirm-small')
} finally {
  await writeFile(join(folder, 'layout.json'), JSON.stringify({ shots, errors }, null, 2))
  await browser.close()
}
if (errors.length) throw Error(errors.join('\n'))

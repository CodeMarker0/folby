import { test, expect, type Page } from '@playwright/test'

async function openGuide(page: Page) {
  await page.goto('/markdown')
  await expect(page.locator('#task .task').first()).toBeEnabled()
}

test('home and docs lead to a localized, keyboard-editable reference without loading the editor', async ({
  page,
}) => {
  const assets: string[] = []
  page.on('request', (req) => assets.push(new URL(req.url()).pathname))
  await page.goto('/')
  await expect(page.locator('#links [href="/markdown"]')).toHaveText('Markdown 入门')
  await expect(page.locator('.learn-link')).toContainText('湖上清晨')
  expect(assets.filter((p) => /parser-|renderer\.worker|katex/i.test(p))).toEqual([])
  await page.locator('.learn-link').click()
  await expect(page.locator('#lessons article')).toHaveCount(22)
  await expect(page.locator('.learn h1')).toHaveText('Markdown 入门')
  await expect(page.locator('#heading .sample-h1')).toHaveText('湖上清晨')
  await expect(page.locator('#task .task').first()).toBeEnabled()
  expect(assets.filter((p) => /play-|renderer\.worker|katex|stats\.worker/i.test(p))).toEqual([])
  await page.locator('#language').selectOption('ja')
  await expect(page.locator('#heading h2')).toHaveText('見出し')
  await expect(page.locator('#heading textarea')).toHaveValue('# 湖の朝')
  await page.locator('#language').selectOption('en')
  await expect(page.locator('#bold .result strong')).toHaveText('camera')
  await expect(page.locator('#lessons')).not.toContainText('点击')
  await page.goto('/docs')
  await page.locator('.guide .learn-link').click()
  await expect(page.locator('h1')).toHaveText('Learn Markdown')
})

test('a first heading shows whitespace and punctuation hints, copies verbatim and resets', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.clip = text
        },
      },
    }),
  )
  await openGuide(page)
  const input = page.getByRole('textbox', { name: '标题', exact: true })
  const hint = page.locator('#heading .tip')
  const mirror = page.locator('#heading pre')
  expect(await mirror.evaluate((el) => getComputedStyle(el, '::after').content)).not.toContain('200b')
  await input.fill('＃ 标题')
  await expect(hint).toContainText('半角符号')
  await input.fill('##标题')
  await expect(hint).toContainText('空格')
  await input.press('Home')
  await input.press('ArrowRight')
  await input.press('ArrowRight')
  await input.press('Space')
  await expect(hint).toBeEmpty()
  await expect(page.locator('#heading .sample-h2')).toHaveText('标题')
  await input.press('Tab')
  const copy = page.locator('#heading [data-copy-example]')
  await expect(copy).toBeFocused()
  await copy.press('Enter')
  await expect(page.locator('body')).toHaveAttribute('data-clip', '## 标题')
  await expect(mirror).toHaveText('## 标题')
  await page.locator('#heading [data-reset]').click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('# 湖上清晨')
  await expect(page.locator('#heading .sample-h1')).toHaveText('湖上清晨')
  await expect(page.locator('#heading pre b')).toHaveText('#')
  await input.fill('')
  await expect(copy).toBeDisabled()
  await expect(page.locator('#heading .result')).toContainText('输入文字')
})
test('search, categories and checkboxes preserve practice text without touching the playground', async ({
  page,
}) => {
  await openGuide(page)
  const task = page.locator('#task')
  const box = task.getByRole('checkbox', { name: '装好相机' })
  await box.click()
  await expect(box).toBeChecked()
  await expect(task.locator('textarea')).toHaveValue('- [x] 充好电\n- [x] 装好相机')
  await box.press('Space')
  await expect(box).not.toBeChecked()
  await expect(task.locator('textarea')).toHaveValue('- [x] 充好电\n- [ ] 装好相机')
  await page.locator('#bold textarea').fill('带上**水壶**')
  await page.locator('[data-filter="3"]').click()
  await expect(page.locator('.sheet article:visible')).toHaveCount(2)
  await expect(page.locator('#image img')).toBeVisible()
  await page.getByRole('searchbox').fill('加粗')
  await expect(page.locator('.empty')).toBeVisible()
  await page.locator('.empty button').click()
  await expect(page.locator('.sheet article:visible')).toHaveCount(22)
  await page.getByRole('searchbox').fill('＊＊')
  await expect(page.locator('#bold strong')).toHaveText('水壶')
  await expect(page.locator('#italic')).toBeHidden()
  await page.getByRole('searchbox').fill('表格')
  await expect(page.locator('#table tbody tr')).toHaveCount(2)
  await page.locator('#table textarea').press('Control+End')
  await page.keyboard.insertText('\n| 8:00 | 山顶 |')
  await expect(page.locator('#table tbody tr')).toHaveCount(3)
  await expect(page.locator('#table td').last()).toHaveText('山顶')
})

test('mobile examples render local images, math and diagrams on demand, in both color schemes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await openGuide(page)
  await expect(page.locator('#heading .mobile-label').first()).toBeVisible()
  await page.locator('[data-filter="5"]').click()
  await page.locator('#formula').scrollIntoViewIfNeeded()
  await expect(page.locator('#formula .katex')).toBeVisible({ timeout: 10000 })
  await page.locator('#diagram').scrollIntoViewIfNeeded()
  const chart = page.locator('#diagram img')
  await expect(chart).toBeVisible({ timeout: 15000 })
  await expect.poll(() => chart.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
  const dark = await chart.getAttribute('src')
  await page.locator('#theme').click()
  await expect.poll(() => chart.getAttribute('src')).not.toBe(dark)
  const formula = page.locator('#math textarea')
  await formula.fill('$x^3$')
  await expect(page.locator('#math .katex')).toBeVisible()
  await page.locator('[data-filter="0"]').click()
  await page.locator('#image').scrollIntoViewIfNeeded()
  await expect
    .poll(() => page.locator('#image img').evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0)
  await page.locator('#link textarea').fill('很长的内容'.repeat(40))
  await expect(page.locator('#link .result')).toContainText('很长的内容')
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1)
})

test('pasted markup stays inert and clipboard denial selects the source for manual copy', async ({
  page,
}) => {
  const external: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('example.org')) external.push(r.url())
  })
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await openGuide(page)
  const text = '![x](https://example.org/p.png) [site](https://example.org) <img src=x onerror=alert(1)>'
  const input = page.locator('#bold textarea')
  await input.fill(text)
  await expect(page.locator('#bold .result')).toContainText('lake.webp')
  await expect(page.locator('#bold .result img,#bold .result a,#bold .result [onerror]')).toHaveCount(0)
  await page.locator('#bold [data-copy-example]').click()
  await expect(input).toBeFocused()
  expect(await input.evaluate((el) => (el as HTMLTextAreaElement).selectionEnd)).toBe(text.length)
  expect(external).toEqual([])
})

test('Chinese composition updates the preview after commit and raw input survives a reset', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Only Chromium exposes native IME events through Playwright CDP')
  await openGuide(page)
  const input = page.locator('#heading textarea')
  await input.fill('## ')
  const session = await page.context().newCDPSession(page)
  await session.send('Input.imeSetComposition', { text: 'chen', selectionStart: 4, selectionEnd: 4 })
  await expect(page.locator('#heading .result')).not.toContainText('chen')
  await session.send('Input.insertText', { text: '晨光' })
  await expect(input).toHaveValue('## 晨光')
  await expect(page.locator('#heading .sample-h2')).toHaveText('晨光')
  await page.locator('#heading [data-reset]').click()
  await expect(input).toHaveValue('# 湖上清晨')
})

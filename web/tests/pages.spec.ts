import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { api, repository, type Release } from '../release'
const snapshot: Release = JSON.parse(readFileSync('dist-web/release.json', 'utf8'))

test('home remains independent of the editor, adapts to locale and persists theme', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (req) => requests.push(req.url()))
  await page.emulateMedia({ colorScheme: 'light' })
  const result = await page.goto('/')
  expect(result?.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.locator('h1')).toContainText('自在展开')
  await expect(page.locator('.screen img')).toHaveAttribute('src', '/editor-zh-light.webp')
  await page.locator('#theme').click()
  await expect(page.locator('.screen img')).toHaveAttribute('src', '/editor-zh-dark.webp')
  await page.locator('.screen').click()
  await expect(page.locator('#zoom')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('#language').selectOption('ja')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('[data-example="diagram"]')).toHaveAttribute(
    'src',
    '/preview-ja-diagram.webp',
  )
  expect(
    requests.filter((url) =>
      /\/(play-|katex|renderer\.worker|stats\.worker)|api\.github\.com/.test(url),
    ),
  ).toEqual([])
  const budget = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((r) => r.name.endsWith('.js'))
      .reduce((sum, r) => sum + (r as PerformanceResourceTiming).decodedBodySize, 0),
  )
  expect(budget).toBeLessThan(70000)
})
test('switching languages replaces the entire changelog and links to the matching guides', async ({
  page,
}) => {
  const versions = readFileSync('CHANGELOG.md', 'utf8').match(/^## /gm)!.length
  await page.goto('/changelog')
  for (const [lang, locale, first, last, suffix, guide] of [
    ['en', 'en', 'Closing the last tab', 'Introduced live Markdown editing', '', '.en'],
    ['ja', 'ja', '最後のタブ', 'ライブ編集', '.ja', '.ja'],
    ['zh', 'zh-CN', '关闭最后一个标签', '提供实时 Markdown 编辑', '.zh-CN', ''],
  ]) {
    await page.locator('#language').selectOption(lang)
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    await expect(page.locator('#changes')).toHaveAttribute('lang', locale)
    await expect(page.locator('#changes h2')).toHaveCount(versions)
    await expect(page.locator('#changes')).toContainText(first)
    await expect(page.locator('#changes p').last()).toContainText(last)
    if (lang !== 'zh') await expect(page.locator('#changes')).not.toContainText('关闭最后一个标签')
    await expect(page.locator('.notes > p a')).toHaveAttribute(
      'href',
      repository + '/blob/master/CHANGELOG' + suffix + '.md',
    )
    await expect(page.locator('footer a[href*="PRIVACY"]')).toHaveAttribute(
      'href',
      repository + '/blob/master/PRIVACY' + suffix + '.md',
    )
    await page.goto('/docs')
    await expect(page.locator('.guide a[href*="GUIDE"]')).toHaveAttribute(
      'href',
      repository + '/blob/master/docs/GUIDE' + guide + '.md',
    )
    await page.goto('/404.html')
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    await expect(page.locator('h1')).toHaveText(
      lang === 'en' ? 'Page not found' : lang === 'ja' ? 'ページが見つかりません' : '找不到这个页面',
    )
    await page.goto('/changelog/')
    await expect(page.locator('#changes')).toContainText(first)
  }
})

test('showcase loads each localized screenshot on demand and zoom keeps the selection', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.addInitScript(() => localStorage.setItem('folby.site.lang', 'ja'))
  await page.setViewportSize({ width: 360, height: 790 })
  await page.goto('/')
  for (const [i, filename] of [
    'editor-ja-light',
    'preview-ja-table',
    'preview-ja-preflight',
    'preview-ja-bundle',
  ].entries()) {
    await page.locator('[data-preview]').nth(i).click()
    await expect(page.locator('[data-preview][aria-pressed=true]')).toHaveCount(1)
    await expect(page.locator('.screen img')).toHaveAttribute('src', '/' + filename + '.webp')
    await expect
      .poll(() => page.locator('.screen img').evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0)
    await page.locator('.screen').click()
    await expect(page.locator('#zoom img')).toHaveJSProperty(
      'src',
      new URL('/' + filename + '.webp', page.url()).href,
    )
    await page.keyboard.press('Escape')
    await fit(page)
  }
  await expect(page.locator('.tour article')).toHaveCount(10)
  for (const mode of [
    'source',
    'create',
    'picture',
    'math',
    'diagram',
    'code',
    'focus',
    'slash',
    'outline',
    'revisions',
  ]) {
    const image = page.locator(`[data-example="${mode}"]`)
    await expect(image).toHaveAttribute('src', '/preview-ja-' + mode + '.webp')
    await expect(image).toBeVisible()
  }
})

test('localized demos start in view, follow theme and revert to the still on failure', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' })
  const gifs: string[] = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path.endsWith('.gif')) gifs.push(path)
  })
  await page.goto('/')
  const shot = page.locator('[data-shot]')
  const control = page.locator('.caption .demo')
  const current = () =>
    shot.evaluate((el: HTMLImageElement) =>
      el.complete && el.naturalWidth ? new URL(el.currentSrc).pathname : '',
    )
  await expect.poll(current).toBe('/editor-zh-light.webp')
  expect(gifs).toEqual([])
  const expectDemo = async (name: string) => {
    // Clicking the sticky navigation can scroll the screenshot out of a short viewport.
    await shot.evaluate((el) => el.scrollIntoView({ behavior: 'instant', block: 'center' }))
    await expect(shot).toBeInViewport({ ratio: 0.45 })
    await expect.poll(current).toBe('/demo-zh-' + name + '.gif')
  }
  await expectDemo('light')
  await expect(control).toHaveAccessibleName('停止演示')
  await page.locator('#theme').click()
  await expectDemo('dark')
  await page.locator('[data-preview="1"]').click()
  await expectDemo('table')
  await page.locator('[data-preview="2"]').click()
  await expectDemo('preflight')
  await page.locator('[data-preview="3"]').click()
  await expectDemo('bundle')
  await page.route('**/demo-zh-source.gif*', (route) => route.fulfill({ status: 404, body: '' }))
  const example = page.locator('[data-example="source"]')
  await example.evaluate((el) => el.scrollIntoView({ behavior: 'instant', block: 'center' }))
  await expect.poll(() => gifs).toContain('/demo-zh-source.gif')
  await expect(page.locator('#show-source .demo')).toBeHidden()
  await expect(example).not.toHaveAttribute('srcset')
  await expect.poll(() => example.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
})

test('visible demos resume on return and respect stop in both normal and enlarged views', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const movie = page.locator('[data-example="create"]')
  const control = page.locator('#show-create .demo')
  const zoom = page.locator('#zoom')
  const zoomMovie = zoom.locator('img')
  const visit = () => movie.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const leave = () =>
    page.locator('h1').evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await expect(movie).not.toHaveAttribute('srcset')
  await visit()
  await expect(movie).toHaveAttribute('srcset', /demo-zh-create\.gif/)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.locator('.tour [srcset]')).toHaveCount(0)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(movie).toHaveAttribute('srcset', /demo-zh-create\.gif/)
  await leave()
  await expect(movie).not.toHaveAttribute('srcset')
  await visit()
  await expect(movie).toHaveAttribute('srcset', /demo-zh-create\.gif/)
  await movie.click()
  await expect(zoomMovie).toHaveAttribute('srcset', /demo-zh-create\.gif/)
  await expect(page.locator('.tour [srcset]')).toHaveCount(0)
  await zoom.locator('.demo').click()
  await expect(zoom).toBeVisible()
  await expect(zoomMovie).not.toHaveAttribute('srcset')
  await page.keyboard.press('Escape')
  await expect(control).toHaveAccessibleName('播放演示')
  await leave()
  await visit()
  await expect(movie).not.toHaveAttribute('srcset')
  await control.click()
  await expect(movie).toHaveAttribute('srcset', /demo-zh-create\.gif/)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(movie).not.toHaveAttribute('srcset')
})

for (const preference of ['reduced motion', 'data saver']) {
  test(`${preference} leaves GIFs opt-in on mobile`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    await page.emulateMedia({
      reducedMotion: preference === 'reduced motion' ? 'reduce' : 'no-preference',
    })
    await page.addInitScript((saveData) => {
      localStorage.setItem('folby.site.lang', 'ja')
      Object.defineProperty(navigator, 'connection', { value: { saveData }, configurable: true })
    }, preference === 'data saver')
    const gifs: string[] = []
    page.on('request', (req) => {
      if (new URL(req.url()).pathname.endsWith('.gif')) gifs.push(req.url())
    })
    await page.goto('/')
    await page.locator('[data-preview="1"]').click()
    const example = page.locator('[data-example="source"]')
    await example.scrollIntoViewIfNeeded()
    const play = page.locator('#show-source .demo')
    await expect(play).toHaveAccessibleName('デモを再生')
    expect(gifs).toEqual([])
    await play.click()
    await expect(example).toHaveAttribute('srcset', /demo-ja-source\.gif/)
    await expect(play).toHaveAccessibleName('デモを停止')
    await play.click()
    await expect(example).not.toHaveAttribute('srcset')
    await expect(play).toHaveAccessibleName('デモを再生')
    expect(gifs.every((url) => url.includes('demo-ja-source.gif'))).toBe(true)
    await fit(page)
  })
}

test('title follows mouse position without moving the layout or tracking touch', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const title = page.locator('.intro h1')
  const box = (await title.boundingBox())!
  const enabled = await page.evaluate(
    () => matchMedia('(any-hover:hover) and (any-pointer:fine) and (forced-colors:none)').matches,
  )
  for (const fraction of [0.22, 0.79]) {
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2)
    if (enabled) {
      await expect(title).toHaveClass(/lit/)
      await expect
        .poll(() => title.evaluate((node) => parseFloat(node.style.getPropertyValue('--pointer-x'))))
        .toBeCloseTo(box.width * fraction, -1)
      await expect
        .poll(() => title.evaluate((node) => getComputedStyle(node, '::after').opacity))
        .toBe('1')
    } else await expect(title).not.toHaveClass(/lit/)
    expect(await title.boundingBox()).toEqual(box)
  }
  await page.mouse.move(0, 0)
  await expect(title).not.toHaveClass(/lit/)
  await title.dispatchEvent('pointermove', {
    pointerType: 'touch',
    clientX: box.x + 40,
    clientY: box.y + 40,
  })
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())))
  await expect(title).not.toHaveClass(/lit/)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await title.hover()
  await expect(title).not.toHaveClass(/lit/)
})

test('direct routes and reloads include indexable HTML, real notes and no source paths', async ({
  page,
  request,
}) => {
  for (const path of ['/', '/changelog', '/docs', '/download', '/markdown']) {
    const res = await request.get(path)
    expect(res.ok()).toBeTruthy()
    const body = await res.text()
    expect(body).toContain('https://folby.byterunning.cn' + path + '"')
    expect(body).toContain('og:image')
    expect(body).toContain('<h1>')
    if (path === '/changelog')
      expect(body).toContain(readFileSync('CHANGELOG.md', 'utf8').match(/^## (.+)$/m)![1])
  }
  for (const path of ['/docs/', '/changelog/', '/markdown/']) {
    await page.goto(path)
    await page.reload()
    await expect(page.locator('main h1')).toBeVisible()
    if (path === '/changelog/')
      await expect(page.locator('#changes a[href$="TESTING.md"]')).toHaveAttribute(
        'href',
        repository + '/blob/master/docs/TESTING.md',
      )
    if (path === '/markdown/') await expect(page.locator('#heading .sample-h1')).toHaveText('湖上清晨')
  }
  expect((await request.get('/tests/devHost.ts')).status()).toBe(404)
})
test('download handles API limits and shows complete stable metadata', async ({ page }) => {
  await page.route(api, (r) => r.fulfill({ status: 403, body: 'rate limited' }))
  await page.goto('/download')
  await expect(page.locator('#network')).toContainText('最近核验')
  await expect(page.locator('[data-platform]')).toHaveCount(Object.keys(snapshot.assets).length)
  for (const [key, asset] of Object.entries(snapshot.assets)) {
    const row = page.locator('[data-platform="' + key + '"]')
    await expect(row.locator('a')).toHaveAttribute('href', asset.url)
    await expect(row.locator('code')).toHaveText(asset.sha256)
    await expect(row).toContainText((asset.size / 1048576).toFixed(2))
  }
})
test('download responds to new stable releases, ignores prereleases and selects macOS', async ({
  page,
}) => {
  const assets = [
    ...Object.values(snapshot.assets).map((asset) => ({ ...asset, digest: 'sha256:' + asset.sha256 })),
    { url: snapshot.checksums, size: 200, digest: '' },
  ].map(({ url, size, digest }) => {
    const name = url.split('/').at(-1)!.replace(snapshot.tag.replace(/^v/, ''), '2.1.3')
    return {
      name,
      state: 'uploaded',
      size,
      digest,
      browser_download_url: repository + '/releases/download/v2.1.3/' + name,
    }
  })
  let prerelease = false
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
    Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' })
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0 })
  })
  await page.route(api, (r) =>
    r.fulfill({
      json: {
        prerelease,
        draft: false,
        published_at: '2027-01-01T12:00:00Z',
        tag_name: 'v2.1.3',
        assets,
      },
    }),
  )
  await page.goto('/download')
  await expect(page.locator('.release-meta')).toContainText('v2.1.3')
  await expect(page.locator('.downloads article').first()).toHaveAttribute('data-platform', 'mac')
  prerelease = true
  await page.reload()
  await expect(page.locator('#network')).toContainText('暂时无法')
  await expect(page.locator('.release-meta')).toContainText(snapshot.tag)
})
test('Windows on ARM gets the native installer while all four Windows links stay accessible', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32' })
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows NT 10.0; Win64; x64' })
    Object.defineProperty(navigator, 'userAgentData', {
      value: { getHighEntropyValues: async () => ({ architecture: 'arm', bitness: '64' }) },
    })
  })
  const names = [
    'x64-setup.exe',
    'x64-portable.zip',
    'arm64-setup.exe',
    'arm64-portable.zip',
    'universal.dmg',
    'amd64.deb',
  ]
  const assets = [...names.map((name) => 'Folby_2.1.3_' + name), 'SHA256SUMS.txt'].map((name) => ({
    name,
    state: 'uploaded',
    size: 1234,
    digest: 'sha256:' + 'a'.repeat(64),
    browser_download_url: repository + '/releases/download/v2.1.3/' + name,
  }))
  await page.route(api, (r) =>
    r.fulfill({
      json: {
        draft: false,
        prerelease: false,
        tag_name: 'v2.1.3',
        published_at: '2027-01-01T12:00:00Z',
        assets,
      },
    }),
  )
  await page.setViewportSize({ width: 360, height: 770 })
  await page.goto('/download')
  await expect(page.locator('[data-platform]')).toHaveCount(6)
  const first = page.locator('[data-platform]').first()
  await expect(first).toHaveAttribute('data-platform', 'windowsArm64')
  await expect(first.locator('a')).toHaveAttribute('href', assets[2].browser_download_url)
  await expect(page.locator('.downloads article small')).toHaveCount(1)
  for (const a of assets.slice(0, 4))
    await expect(page.locator('.downloads a[href="' + a.browser_download_url + '"]')).toBeVisible()
  await fit(page)
})
async function fit(page: Page) {
  const box = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  expect(box[0]).toBeLessThanOrEqual(box[1] + 1)
}
test('small screens have accessible navigation and a collapsible sidebar', async ({ page }) => {
  await page.route(api, (r) => r.abort())
  await page.setViewportSize({ width: 360, height: 770 })
  for (const path of ['/', '/download', '/changelog', '/docs', '/markdown']) {
    await page.goto(path)
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await fit(page)
  }
  await page.locator('#menu').click()
  await page.locator('#links [href="/play"]').click()
  await page.waitForURL('**/play')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 15000 })
  await fit(page)
  await expect(page.locator('#sidebar')).not.toBeVisible()
  await page.locator('#left button').click()
  await expect(page.locator('#sidebar')).toBeVisible()
  await page.locator('.tree-node').filter({ hasText: '写作指南' }).click()
  await expect(page.locator('#sidebar')).not.toBeVisible()
  await expect(page.locator('.cm-content')).toContainText('KaTeX')
  await expect(page.locator('.katex').first()).toBeVisible()
})

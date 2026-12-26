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
  await page.locator('[data-step="1"]').click()
  await expect(page.locator('[data-example]')).toHaveAttribute('src', '/preview-diagram.webp')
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
test('direct routes and reloads include indexable HTML, real notes and no source paths', async ({
  page,
  request,
}) => {
  for (const path of ['/', '/changelog', '/docs', '/download']) {
    const res = await request.get(path)
    expect(res.ok()).toBeTruthy()
    const body = await res.text()
    expect(body).toContain('https://folby.byterunning.cn' + path + '"')
    expect(body).toContain('og:image')
    expect(body).toContain('<h1>')
    if (path === '/changelog')
      expect(body).toContain(readFileSync('CHANGELOG.md', 'utf8').match(/^## (.+)$/m)![1])
  }
  for (const path of ['/docs/', '/changelog/']) {
    await page.goto(path)
    await page.reload()
    await expect(page.locator('main h1')).toBeVisible()
  }
  expect((await request.get('/tests/devHost.ts')).status()).toBe(404)
  await expect(page.locator('#changes a[href$="TESTING.md"]')).toHaveAttribute(
    'href',
    repository + '/blob/master/docs/TESTING.md',
  )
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
  for (const path of ['/', '/download', '/changelog', '/docs']) {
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

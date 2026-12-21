import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const regional = {
  'zh-TW': 'zh-HK',
  ko: 'ko-KR',
  de: 'de-AT',
  es: 'es-MX',
  fr: 'fr-CA',
  'pt-BR': 'pt-BR',
  ru: 'ru-RU',
}
const dictionaries = new Map<string, Record<string, string>>()
for (const tag of Object.keys(regional))
  dictionaries.set(tag, JSON.parse(readFileSync('src-tauri/locales/' + tag + '.json', 'utf8')))

async function start(page: Page) {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
}

for (const [tag, locale] of Object.entries(regional)) {
  const dict = dictionaries.get(tag)!
  test.describe(tag, () => {
    test.use({ locale })
    test('opens the local notebook, search and rendered F1 guide', async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await start(page)
      await expect(page.locator('html')).toHaveAttribute('lang', tag)
      await expect(page.locator('.tab.current')).toHaveText(dict['湖上清晨.md'].slice(0, -3))
      await expect(page.locator('.qy-image img[src]').first()).toBeVisible()
      await expect(page.locator('.cm-content')).toHaveAttribute('aria-label', dict['Markdown 编辑器'])
      await expect(page.locator('#state')).toHaveText(dict['已保存'])
      await expect(page.locator('.fmt-bold')).toHaveAccessibleName(dict['加粗'])
      await page.keyboard.press('Control+f')
      await expect(page.locator('.qy-find input[name=search]')).toHaveAttribute(
        'placeholder',
        dict['查找'],
      )
      await page.keyboard.press('Escape')
      await page.keyboard.press('F1')
      await expect(page.locator('.tab.current')).toHaveText(dict['写作指南.md'].slice(0, -3))
      await page.keyboard.press('Control+End')
      const diagram = page.locator('.qy-diagram').first()
      await diagram.scrollIntoViewIfNeeded({ timeout: 10000 })
      await expect(diagram).toHaveAttribute('data-status', 'ready', { timeout: 15000 })
      expect(errors).toEqual([])
    })
  })
}

test('loads only requested packs and respects a manual choice when the system changes', async ({
  page,
}) => {
  const packs = new Set<string>()
  page.on('request', (request) => {
    const match = /\/src-tauri\/locales\/([^/]+)\.json$/.exec(new URL(request.url()).pathname)
    if (match) packs.add(match[1])
  })
  await start(page)
  expect([...packs]).toEqual([])
  const change = (languages: string[]) =>
    page.evaluate((languages) => {
      Object.defineProperty(navigator, 'languages', { value: languages, configurable: true })
      window.dispatchEvent(new Event('languagechange'))
    }, languages)
  await change(['nl-NL', 'fr-CA'])
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await expect(page.locator('.tab.current')).toHaveText('湖上清晨')
  await expect(page.locator('.tab.current .close-tab')).toHaveAccessibleName(
    dictionaries.get('fr')!['关闭 {name}'].replace('{name}', '湖上清晨.md'),
  )
  await page.keyboard.press('Control+,')
  await page.locator('.preferences #prefs-content-0 select').first().selectOption('ko')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
  await page.keyboard.press('Escape')
  await change(['es-ES'])
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
  await page.keyboard.press('F1')
  await expect(page.locator('.tab.current')).toHaveText(
    dictionaries.get('ko')!['写作指南.md'].slice(0, -3),
  )
  expect([...packs].sort()).toEqual(['fr', 'ko'])
})

test('all settings pages fit the minimum window and the chosen locale survives restart', async ({
  page,
}) => {
  test.setTimeout(120000)
  await page.setViewportSize({ width: 660, height: 460 })
  await start(page)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('Unicode 🖋️ 多言語')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Control+,')
  for (const [tag, dict] of dictionaries) {
    await page.locator('.preferences #prefs-content-0 select').first().selectOption(tag)
    const prefs = page.getByRole('dialog', { name: dict['偏好设置'], exact: true })
    await expect(prefs).toBeVisible()
    const select = prefs.getByRole('combobox', { name: dict['界面语言'], exact: true })
    await expect(select).toHaveValue(tag)
    await expect(select.locator('option')).toHaveCount(11)
    const pages = prefs.getByRole('tab')
    for (let i = 0; i < 6; i++) {
      await pages.nth(i).click()
      const overflow = await prefs.evaluate((root) =>
        [
          ...root.querySelectorAll(
            '.prefs-nav, .prefs-nav button,.prefs-page,.prefs-page .setting-row,.prefs-page .theme-choice',
          ),
        ]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => [n.className, n.textContent?.slice(0, 35), n.clientWidth, n.scrollWidth]),
      )
      expect.soft(overflow, tag + ' page ' + i).toEqual([])
    }
    await pages.first().click()
    await expect(page.locator('#state')).toHaveText(dict['未保存'])
    await expect(page.locator('.tab.current')).toContainText(dict['未命名'])
  }
  await page.keyboard.press('Escape')
  await page.keyboard.insertText('|')
  await expect(page.locator('.cm-content')).toHaveText('Unicode 🖋️ 多言|語')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.cm-content')).toHaveText('Unicode 🖋️ 多言語')
  const tag = Array.from(dictionaries.keys()).at(-1)!
  await page.waitForFunction(
    (tag) => JSON.parse(localStorage.getItem('settings') || '{}').language === tag,
    tag,
  )
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('html')).toHaveAttribute('lang', tag)
  await expect(page.locator('.fmt-bold')).toHaveAccessibleName(dictionaries.get(tag)!['加粗'])
})

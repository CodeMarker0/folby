import { test, expect, type Page } from '@playwright/test'
const cases = [
  {
    locale: 'en-GB',
    lang: 'en',
    article: 'Morning Lake',
    settings: 'Settings',
    editor: 'Markdown editor',
    guide: 'Writing Guide',
    langLabel: 'Language',
    bold: 'Bold',
    search: 'Find',
    theme: 'Appearance',
    saved: 'Saved',
  },
  {
    locale: 'ja-JP',
    lang: 'ja',
    article: '湖の朝',
    settings: '設定',
    editor: 'Markdown エディタ',
    guide: '執筆ガイド',
    langLabel: '表示言語',
    bold: '太字',
    search: '検索',
    theme: '外観',
    saved: '保存済み',
  },
] as const
async function start(page: Page) {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('#brand strong')).toHaveText('Folby')
  await expect(page).toHaveTitle(/ — Folby$/)
}
for (const language of cases)
  test.describe(language.locale, () => {
    test.use({ locale: language.locale })
    test('starts with the matching sample set and localized editor controls', async ({ page }) => {
      await start(page)
      await expect(page.locator('html')).toHaveAttribute('lang', language.lang)
      await expect(page.locator('.tab.current')).toContainText(language.article)
      await expect(page.locator('.qy-image img')).toBeVisible()
      await expect(page.locator('.cm-content')).toHaveAttribute('aria-label', language.editor)
      await expect(page.locator('#state')).toHaveText(language.saved)
      await expect(page.locator('.fmt-bold')).toHaveAccessibleName(language.bold)
      await page.keyboard.press('Control+f')
      await expect(page.locator('.qy-find input[name=search]')).toHaveAttribute(
        'placeholder',
        language.search,
      )
      await page.keyboard.press('Escape')
      await page.keyboard.press('Control+,')
      await expect(page.getByRole('dialog', { name: language.settings })).toBeVisible()
      await expect(page.getByRole('tab', { name: language.theme })).toBeVisible()
      await expect(page.getByRole('combobox', { name: language.langLabel })).toHaveValue('system')
      if (language.lang === 'en') {
        const leaked = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              '#workspace button,dialog label,dialog h3,dialog small,dialog button,dialog strong,dialog select,dialog option:not([value])',
            ),
          ]
            .flatMap((n) => [n.getAttribute('aria-label'), n.tagName === 'SELECT' ? '' : n.textContent])
            .filter((s) => s && /[\u4e00-\u9fff]/.test(s)),
        )
        expect(leaked).toEqual([])
      }
      await page.keyboard.press('Escape')
      await page.keyboard.press('F1')
      await expect(page.locator('.tab.current')).toContainText(language.guide)
      await page.keyboard.press('Control+End')
      await expect(page.locator('.qy-diagram[data-status="ready"]')).toHaveCount(1, { timeout: 15000 })
    })
  })
test('switch language with a dirty document, preserve caret, undo history and persisted choice', async ({
  page,
}) => {
  await start(page)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('保留我的内容')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Control+,')
  await page.getByRole('combobox', { name: '界面语言' }).selectOption('en')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(1)
  await expect(page.locator('.fmt-bold')).toHaveAccessibleName('Bold')
  await expect(page.locator('#state')).toHaveText('Unsaved')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('ja')
  await expect(page.locator('.fmt-bold')).toHaveAccessibleName('太字')
  await expect(page.getByRole('dialog', { name: '設定' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-content')).toHaveText('保留我的内容')
  await page.keyboard.insertText('挿入')
  await expect(page.locator('.cm-content')).toHaveText('保留我的内挿入容')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.cm-content')).toHaveText('保留我的内容')
  await page.keyboard.press('Control+w')
  await page.getByRole('button', { name: '保存しない', exact: true }).click()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('settings') || '{}').language === 'ja',
  )
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
  await expect(page.locator('.fmt-bold')).toHaveAccessibleName('太字')
})
test('inserting a Mermaid block via the slash menu renders a diagram offline and allows editing', async ({
  page,
}) => {
  await start(page)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('/')
  await page.getByRole('menuitem', { name: 'Mermaid 图表' }).click()
  const diagram = page.locator('.qy-diagram[data-status=ready]')
  await expect(diagram).toBeVisible({ timeout: 15000 })
  await diagram.click()
  await expect(page.locator('.cm-content')).toContainText('flowchart LR')
})

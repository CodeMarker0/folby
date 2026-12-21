import { expect, test } from '@playwright/test'

test('about opens the exact Folby project only on request', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  const opened: string[] = []
  await page.exposeFunction('recordLink', (href: string) => opened.push(href))
  await page.evaluate(async () => {
    const modulePath = '/tests/devHost.ts'
    const dev: typeof import('./devHost') = await import(modulePath)
    dev.simulate('browse', ({ href }) =>
      (window as Window & typeof globalThis & { recordLink: (href: string) => void }).recordLink(
        String(href),
      ),
    )
  })
  await page.locator('.app-menu').click()
  await page.getByRole('menuitem', { name: '关于 Folby' }).click()
  const about = page.locator('dialog.about')
  const link = about.getByRole('link', { name: /GitHub.*Star/ })
  const url = 'https://github.com/CodeMarker0/folby'
  await expect(link).toHaveAttribute('href', url)
  expect(opened).toEqual([])
  await link.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => opened).toEqual([url])
  await expect(about).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(about).toHaveCount(0)
})

test('tab hides the Markdown extension but the full filename remains available', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  const tab = page.locator('.tab.current')
  await expect(tab).toHaveText('湖上清晨')
  await expect(tab).toHaveAccessibleName('湖上清晨.md')
  await expect(tab).toHaveAttribute('title', /湖上清晨\.md$/)
  await expect(page).toHaveTitle(/湖上清晨\.md — Folby/)
  await expect(tab.locator('.close-tab')).toHaveAccessibleName('关闭 湖上清晨.md')
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('修改')
  await expect(tab).toHaveText('湖上清晨')
  await expect(tab).toHaveAccessibleName('湖上清晨.md，未保存')
})

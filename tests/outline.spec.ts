import { expect, test, type Page } from '@playwright/test'

async function paste(page: Page, text: string) {
  await page.locator('.cm-content').evaluate((target, raw) => {
    const data = new DataTransfer()
    data.setData('text/plain', raw)
    target.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
    )
  }, text)
}

test('outline jumps leave space below the heading in live and source mode', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  const paragraphs = '段落内容。\n\n'.repeat(45)
  await paste(page, '# 开篇\n\n' + paragraphs + '## 导航目标\n\n' + paragraphs)
  for (const mode of ['live', 'source', 'typewriter']) {
    if (mode === 'source') await page.keyboard.press('Control+Slash')
    if (mode === 'typewriter') {
      await page.keyboard.press('Control+Slash')
      await page.keyboard.press('F9')
    }
    await page.keyboard.press('Control+Home')
    await page.locator('.outline-item').filter({ hasText: '导航目标' }).click()
    await expect
      .poll(
        () =>
          page
            .locator('.cm-line')
            .filter({ hasText: '导航目标' })
            .evaluate((line) => {
              const viewport = line.closest('.cm-scroller')!
              const margin = line.getBoundingClientRect().top - viewport.getBoundingClientRect().top
              return margin >= 12 && margin <= 65
            }),
        { message: mode },
      )
      .toBe(true)
    await expect(page.locator('.outline-item.current')).toHaveText('导航目标')
    await expect(page.locator('.cm-content')).toBeFocused()
  }
})

test('large outline draws only the viewport and follows changes before hidden headings', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  // Exercise the real DOM paste/input path, independent of the dev file adapter.
  const text = Array.from(
    { length: 14000 },
    (_, i) => '## 第 ' + (i + 1) + ' 章\n\n写一段中文。\n\n',
  ).join('')
  await paste(page, text)
  await expect(page.locator('.position')).toContainText('行 56001')
  await expect(page.locator('.outline-item.current')).toHaveText('第 14000 章', { timeout: 10000 })
  expect(await page.locator('.outline-item').count()).toBeLessThan(45)
  await page.keyboard.press('Control+Home')
  await expect(page.locator('.outline-item.current')).toHaveText('第 1 章')
  await page.keyboard.insertText('# 序章\n\n')
  await expect(page.locator('.outline-item').first()).toHaveText('序章')
  await page.locator('.outline-item').first().focus()
  await page.keyboard.press('End')
  await expect(page.locator('.outline-item').last()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.position')).toContainText('行 55999')
  await expect(page.locator('.outline-item.current')).toHaveText('第 14000 章')
  await page.keyboard.press('Control+e')
  await expect(page.locator('.mode-label')).toContainText('源码')
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('## 终章')
  await expect(page.locator('.outline-item.current')).toHaveText('终章')
  await page.keyboard.press('Control+n')
  await expect(page.locator('.outline-item')).toHaveCount(0)
  await page.waitForTimeout(600)
  await expect(page.locator('.stat-text')).toContainText('0 字')
})
test('a long document edit never regresses to a pending earlier snapshot after a tab switch', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+n')
  await paste(page, '# 首篇\n\n' + '第一个文本。\n'.repeat(15000))
  await page.keyboard.press('Control+n')
  await paste(page, '# 次篇\n\n' + '新稿。\n'.repeat(6000))
  await expect(page.locator('.outline-item')).toHaveText('次篇')
  await expect(page.locator('.stat-text')).toContainText('12,002 字')
  await page.keyboard.press('Control+Tab')
  await expect(page.locator('.outline-item').first()).toHaveText('湖上清晨')
  await page.keyboard.press('Control+Tab')
  await expect(page.locator('.outline-item')).toHaveText('首篇')
  await expect(page.locator('.stat-text')).toContainText('75,002 字')
})

import { test, expect, type Page } from '@playwright/test'
const old = ['# 湖边的信', '', '小船停在岸边。', '', '当时是清晨。', '', '一只白鹭掠过。'].join('\n')
const now = ['# 秋天的信', '', '小船又回到岸边。', '', '当时是清晨。', '', '远山亮了。'].join('\n')
async function replace(page: Page, markdown: string) {
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(markdown)
}
async function open(page: Page) {
  await page.locator('.app-menu').click()
  await page.getByRole('menuitem', { name: '版本历史', exact: true }).click()
  await expect(page.locator('dialog.history')).toBeVisible()
}
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const content = async (page: Page) =>
  (await page.locator('.cm-content .cm-line').allTextContents()).join('\n')
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.keyboard.press('Control+e')
  await replace(page, old)
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
  await replace(page, now)
  await page.keyboard.press('Control+s')
  await expect(page.locator('#state')).toHaveText('已保存')
})
test('select two of three changes, preserve the rest of current draft and undo them together', async ({
  page,
}) => {
  await open(page)
  await expect(page.locator('.revision-card')).toHaveCount(3)
  await page.getByLabel('选择第 1 行的差异').check()
  await page.getByLabel('选择第 7 行的差异').check()
  await click(page, '查看原文')
  await expect(page.locator('.snapshot pre')).toHaveText(old)
  await click(page, '对比当前稿')
  await expect(page.locator('.revision-card.selected')).toHaveCount(2)
  await click(page, '恢复所选')
  await expect(page.locator('#warning')).toContainText('手动保存')
  await expect(page.locator('#state')).toHaveText('未保存')
  expect(await content(page)).toBe(old.replace('小船停在岸边。', '小船又回到岸边。'))
  await page.keyboard.press('Control+z')
  expect(await content(page)).toBe(now)
  await expect(page.locator('#state')).toHaveText('已保存')
  await page.keyboard.press('Control+s')
  await expect(page.locator('#warning')).not.toBeVisible()
})
test('historical snapshot opens independently and never overwrites the current tab', async ({
  page,
}) => {
  await open(page)
  await expect(page.locator('.revision-status')).toContainText('3 处差异')
  await click(page, '在新标签打开')
  await expect(page.locator('.tab')).toHaveCount(2)
  expect(await content(page)).toBe(old)
  await page.keyboard.press('Control+Tab')
  expect(await content(page)).toBe(now)
})
test('late version content cannot win after selecting a more recent entry', async ({ page }) => {
  await page.evaluate(async () => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate('read_history', ({ id }: any) =>
      id === '1'
        ? '快速版本'
        : new Promise((resolve) => {
            document.addEventListener('release-history', () => resolve('过期的版本'), { once: true })
          }),
    )
  })
  await open(page)
  await page.locator('.timeline button').last().click()
  await click(page, '查看原文')
  await expect(page.locator('.snapshot pre')).toHaveText('快速版本')
  await page.evaluate(() => document.dispatchEvent(new Event('release-history')))
  await expect(page.locator('.snapshot pre')).toHaveText('快速版本')
  await click(page, '恢复这个版本')
  expect(await content(page)).toBe('快速版本')
})

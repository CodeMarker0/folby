import { expect, test } from '@playwright/test'

test('active tab follows narrow resizes, selected disk tabs reopen and navigate by keyboard', async ({
  page,
}) => {
  await page.goto('/')
  await page.waitForSelector('[data-ready=true]')
  await page.locator('.tree-node').filter({ hasText: '语法速查' }).click()
  await expect(page.locator('.tab.current')).toContainText('语法速查')
  await page.locator('.tree-node').filter({ hasText: '阅读清单' }).click()
  await expect(page.locator('.tab.current')).toContainText('阅读清单')
  for (const width of [660, 960, 720, 760, 680]) {
    await page.setViewportSize({ width, height: 500 })
    await expect
      .poll(() =>
        page.locator('.tab.current').evaluate((n) => {
          const parent = n.parentElement!.getBoundingClientRect(),
            tab = n.getBoundingClientRect()
          return parent.left <= tab.left + 1 && parent.right >= tab.right - 1
        }),
      )
      .toBeTruthy()
  }
  await page.keyboard.press('Control+w')
  await expect(page.locator('.tab.current')).toContainText('语法速查')
  await page.keyboard.press('Control+Shift+t')
  await expect(page.locator('.tab.current')).toContainText('阅读清单')
  await page.getByRole('button', { name: '所有标签页' }).click()
  await page.locator('.palette input').fill('湖上清晨')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab.current')).toContainText('湖上清晨')
  await page.locator('.tab.current').focus()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab.current')).toContainText('阅读清单')
})

test('pointer reordering keeps selection history, input and dirty state bound to the right tab', async ({
  page,
}) => {
  await page.goto('/')
  await page.waitForSelector('[data-ready=true]')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('长夜有风')
  await page.locator('.tree-node').filter({ hasText: '语法速查' }).click()
  await expect(page.locator('.tab.current')).toContainText('语法速查')
  const old = await page.locator('.tab').nth(1).boundingBox()
  const dest = await page.locator('.tab').first().boundingBox()
  await page.mouse.move(old!.x + 40, old!.y + 15)
  await page.mouse.down()
  await page.mouse.move(dest!.x + 20, dest!.y + 15, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('.tab').first()).toContainText('未命名')
  await page
    .locator('.tab')
    .first()
    .click({ position: { x: 30, y: 12 } })
  await expect(page.locator('.cm-content')).toHaveText('长夜有风')
  await expect(page.locator('.tab.current .dirty')).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(page.locator('#state')).toHaveText('新文稿')
  await page.keyboard.press('Control+y')
  await expect(page.locator('.cm-content')).toHaveText('长夜有风')
})

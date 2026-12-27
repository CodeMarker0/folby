import { expect, test } from '@playwright/test'

test('closing Untitled 4 leaves no tab until the user explicitly creates another document', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('settings', JSON.stringify({ language: 'en', initialized: true }))
  })
  await page.goto('/')
  await page.waitForSelector('[data-ready=true]')
  const tab = page.locator('.tab.current')
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Control+n')
    await page.locator('.tab').first().locator('.close-tab').click()
    await expect(page.locator('.tab')).toHaveCount(1)
  }
  await expect(tab).toHaveText('Untitled 4')
  await tab.locator('.close-tab').click()
  const empty = page.locator('#empty-workspace')
  await expect(page.locator('.tab')).toHaveCount(0)
  await expect(page).toHaveTitle('Folby')
  await expect(empty.locator('img')).toHaveAttribute('src', '/folby.svg')
  await expect(empty.locator('kbd')).toHaveText(['Ctrl + N', 'Ctrl + O', 'Ctrl + Shift + O'])
  for (const selector of ['#page', '#toolbar', '#status', '.outline', '#actions .export'])
    await expect(page.locator(selector)).toBeHidden()
  for (const key of ['Control+w', 'Control+Tab', 'Control+Shift+PageUp', 'Control+s', 'Control+p', 'F8'])
    await page.keyboard.press(key)
  await expect(empty).toBeVisible()
  await expect(page.locator('.tab, dialog[open]')).toHaveCount(0)
  await empty.locator('.start-action').first().click()
  await expect(tab).toHaveText('Untitled 5')
  await expect(page.locator('.cm-content')).toBeFocused()
  await page.keyboard.insertText('Keep this draft')
  await tab.locator('.close-tab').click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.locator('.cm-content')).toHaveText('Keep this draft')
  await expect(tab).toHaveText('Untitled 5')
  await page.keyboard.press('Control+w')
  await page.locator('dialog .discard').click()
  await expect(empty).toBeVisible()
  await expect(page.locator('.cm-content')).not.toContainText('Keep this draft')
  await page.keyboard.press('Control+n')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.cm-placeholder')).toBeVisible()
  await expect(tab).toHaveText('Untitled 6')
})

test('all close gestures reach the workspace, recents reopen and clear in place', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  const tab = page.locator('.tab.current')
  const empty = page.locator('#empty-workspace')
  await expect(tab).toHaveText('湖上清晨')
  await tab.click({ button: 'middle' })
  await expect(empty).toBeVisible()
  const recent = empty.locator('.recent-file')
  await expect(recent).toContainText('湖上清晨.md')
  await recent.click()
  await expect(tab).toHaveText('湖上清晨')
  await tab.focus()
  await page.keyboard.press('Delete')
  await expect(empty).toBeVisible()
  await page.keyboard.press('Control+Shift+t')
  await expect(tab).toHaveText('湖上清晨')
  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /关闭标签页/ }).click()
  await expect(empty).toBeVisible()
  await empty.locator('.recent-heading').click()
  await page.locator('.palette').getByText('清除最近打开记录').click()
  await expect(recent).toHaveCount(0)
  await expect(empty).toBeVisible()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('settings') || '{}').emptyWorkspace)
  await page.reload()
  await expect(empty).toBeVisible()
  await expect(page.locator('.tab')).toHaveCount(0)
  await page.keyboard.press('Control+n')
  await expect(page.locator('.cm-content')).toBeFocused()
  expect(errors).toEqual([])
})

test('opening a folder, a file or cancelling a picker from an empty workspace', async ({ page }) => {
  await page.addInitScript(() => {
    const handlers = new Map<string, (args: { folder: boolean }) => unknown>()
    Object.assign(globalThis, { testImageHandlers: handlers })
    let cancel = true
    handlers.set('pick', ({ folder }) => {
      if (cancel) {
        cancel = false
        return []
      }
      return [folder ? 'D:/Folby 手记' : 'D:/Folby 手记/语法速查.md']
    })
    localStorage.setItem('settings', JSON.stringify({ initialized: true, sidebar: false }))
  })
  await page.goto('/')
  await page.locator('.close-tab').click()
  const empty = page.locator('#empty-workspace')
  await empty.getByRole('button', { name: '打开文稿', exact: true }).click()
  await expect(empty).toBeVisible()
  await empty.getByRole('button', { name: '打开文件夹', exact: true }).click()
  await expect(page.locator('.tree-node').filter({ hasText: '语法速查' })).toBeVisible()
  await expect(page.locator('.tab')).toHaveCount(0)
  await page.keyboard.press('Control+o')
  await expect(page.locator('.tab')).toHaveText('语法速查')
  await expect(page.locator('.cm-content')).toBeFocused()
})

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

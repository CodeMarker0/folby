import { expect, test, type Page } from '@playwright/test'

const picture = '插图/湖上.webp'
const table = '| Name | Data |\n| --- | --- |\n| One | Lake |\n| Two | $x^2$ |'
const doc = (grid = table) => 'Intro\n\n' + grid + '\n\nEnd'
const cell = (page: Page, index: number) => page.locator('.qy-table td').nth(index)
const field = (page: Page) => page.locator('.qy-table textarea')
const imageButton = (page: Page) => page.locator('#toolbar .fmt-image')

async function open(page: Page, text = doc()) {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.evaluate(async (src) => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate('pick_image', () => 'data:image/png;base64,c2FtcGxl')
    simulate('save_image', () => src)
  }, picture)
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(text)
  await expect(cell(page, 0)).toBeVisible()
}

async function expectSource(page: Page, expected: string) {
  await page.keyboard.press('Control+/')
  await expect(page.locator('.cm-line')).toHaveText(expected.split('\n'))
  await page.keyboard.press('Control+/')
}

test('toolbar inserts a real inline image at the selected cell and undo restores only that cell', async ({
  page,
}) => {
  await open(page)
  await cell(page, 1).click()
  await imageButton(page).click()
  const img = cell(page, 1).locator('img')
  await expect(img).toBeVisible()
  await expect(img).toHaveAttribute('alt', 'Lake')
  await expect(cell(page, 3).locator('.katex')).toBeVisible()
  await expectSource(page, doc(table.replace('Lake', '![Lake](' + picture + ')')))
  await page.keyboard.press('Control+z')
  await expect(cell(page, 1)).toHaveText('Lake')
  await page.keyboard.press('Control+Shift+z')
  await expect(img).toBeVisible()
  await expect(page.locator('.qy-table tr')).toHaveCount(3)
})

test('selected emoji and a literal pipe stay in the alt text without adding columns', async ({
  page,
}) => {
  const label = '湖🌊\\|海'
  await open(page, doc(table.replace('Lake', label)))
  await cell(page, 1).click()
  await imageButton(page).click()
  await expect(cell(page, 1).locator('img')).toHaveAttribute('alt', '湖🌊|海')
  await expect(page.locator('.qy-table td')).toHaveCount(4)
  await expectSource(page, doc(table.replace('Lake', '![' + label + '](' + picture + ')')))
})

test('paste an image into an empty padded cell without changing columns', async ({ page }) => {
  await open(page, doc(table.replace('| One | Lake |', '| One |')))
  await cell(page, 1).click()
  const intercepted = await field(page).evaluate((input) => {
    const files = new DataTransfer()
    files.items.add(new File(['png'], 'pic.png', { type: 'image/png' }))
    return !input.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: files }),
    )
  })
  expect(intercepted).toBe(true)
  await expect(cell(page, 1).locator('img')).toBeVisible()
  await expect(cell(page, 0)).toHaveText('One')
  await expect(cell(page, 2)).toHaveText('Two')
  await expect(page.locator('.qy-table td')).toHaveCount(4)
})

test('first save keeps the selected cell as the insertion target', async ({ page }) => {
  await open(page)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText(doc())
  await cell(page, 1).click()
  await imageButton(page).click()
  await page.getByRole('button', { name: '保存文稿', exact: true }).click()
  await expect(cell(page, 1).locator('img')).toBeVisible()
  await expectSource(page, doc(table.replace('Lake', '![Lake](' + picture + ')')))
})

test('switching cells during image selection never sends the result to a new target', async ({
  page,
}) => {
  await open(page)
  await page.evaluate(async () => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate(
      'pick_image',
      () =>
        new Promise((resolve) => {
          document.body.dataset.picker = 'open'
          document.addEventListener('picked', () => resolve('data:image/png;base64,cGlj'), {
            once: true,
          })
        }),
    )
    simulate('save_image', () => {
      document.body.dataset.saved = 'unexpected'
    })
  })
  await cell(page, 1).click()
  await imageButton(page).click()
  await expect(page.locator('body')).toHaveAttribute('data-picker', 'open')
  await cell(page, 2).click()
  await page.evaluate(() => document.dispatchEvent(new Event('picked')))
  await expect(page.locator('.toast')).toContainText('选区已变化')
  await expect(page.locator('body')).not.toHaveAttribute('data-saved', 'unexpected')
  await expect(field(page)).toHaveValue('Two')
  await expect(cell(page, 1)).toHaveText('Lake')
})

test('the formula action edits the active input, then renders after Tab', async ({ page }) => {
  await open(page)
  await cell(page, 1).click()
  await page.getByRole('button', { name: '更多格式' }).click()
  await page.getByRole('menuitem', { name: '行内公式' }).click()
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue('$Lake$')
  await page.keyboard.insertText('E=mc^2')
  await page.keyboard.press('Tab')
  await expect(cell(page, 1).locator('.katex')).toBeVisible()
  await expectSource(page, doc(table.replace('Lake', '$E=mc^2$')))
})

test('a source cell uses inline insertion even in an empty column', async ({ page }) => {
  await open(page, doc(table.replace('Lake', '')))
  await page.keyboard.press('Control+/')
  await page.keyboard.press('Control+Home')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await imageButton(page).click()
  await expect(page.locator('.cm-line')).toHaveText(
    doc(table.replace('Lake', '![图片](' + picture + ')')).split('\n'),
  )
  await page.keyboard.press('Control+/')
  await page.keyboard.press('Control+End')
  await expect(cell(page, 1).locator('img')).toBeVisible()
})

test('upload rewrites only the selected table image after a preceding cell shifts', async ({ page }) => {
  const md = '![lake](' + picture + ')'
  await open(page, doc(table.replace('Lake', md + ' ' + md)))
  await cell(page, 0).click()
  await page.keyboard.insertText('A much longer label')
  await page.keyboard.press('Escape')
  const images = cell(page, 1).locator('.qy-image')
  await expect(images).toHaveCount(2)
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '图片', exact: true }).click()
  await page.getByLabel('上传服务').selectOption('picgo')
  await page.keyboard.press('Escape')
  const remote = 'https://cdn.example.com/uploaded.webp'
  await page.evaluate(async (url) => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate('upload_image', () => ({ url }))
  }, remote)
  await images.nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '上传至图床' }).click()
  await page.getByRole('button', { name: '确认上传' }).click()
  await expect(images.nth(0)).toHaveAttribute('data-qy-src', picture)
  await expect(images.nth(1)).toHaveAttribute('data-qy-src', remote)
  await page.keyboard.press('Control+z')
  await expect(images.nth(1)).toHaveAttribute('data-qy-src', picture)
})

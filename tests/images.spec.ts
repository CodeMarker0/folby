import { test, expect, type Page } from '@playwright/test'
const remote = 'https://cdn.example.com/images/lake.webp'
const image = (page: Page) => page.locator('.qy-image').first()
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
async function action(page: Page, name: string) {
  await image(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name, exact: true }).click()
}
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await expect(image(page).locator('img')).toBeVisible()
})
test('open full size with the hover menu, configure PicGo, cancel and upload just once', async ({
  page,
}) => {
  await image(page).hover()
  await click(page, '图片操作')
  await page.getByRole('menuitem', { name: '放大查看' }).click()
  await expect(page.locator('dialog.image-zoom img')).toBeVisible()
  await page.keyboard.press('Escape')
  await action(page, '上传至图床')
  await page.getByLabel('上传服务').selectOption('picgo')
  await page.getByLabel('本机端口').fill('39145')
  await page.keyboard.press('Escape')
  await page.evaluate(async (url) => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate('upload_image', ({ request }: any) => {
      if (
        request.token !== 'test-synthetic' ||
        request.kind !== 'picgo' ||
        request.endpoint !== 'http://127.0.0.1:39145/upload' ||
        request.source.src !== '插图/湖上.webp'
      )
        throw Error('Bad upload payload')
      document.body.dataset.upload = 'sent'
      return { url }
    })
  }, remote)
  await action(page, '上传至图床')
  await click(page, '取消')
  await expect(page.locator('body')).not.toHaveAttribute('data-upload', 'sent')
  await action(page, '上传至图床')
  await page.getByLabel('访问令牌').fill('test-synthetic')
  await click(page, '确认上传')
  await expect(image(page)).toHaveAttribute('data-qy-src', remote)
  await expect(page.locator('#state')).toHaveText('未保存')
  await page.keyboard.press('Control+z')
  await expect(image(page)).toHaveAttribute('data-qy-src', '插图/湖上.webp')
  await expect(page.locator('#state')).toHaveText('已保存')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('settings') || '{}').picgoPort === 39145,
  )
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-synthetic')
})
test('opening remote image is offline, one explicit fetch supports redisplay and expires on tab switch', async ({
  page,
}) => {
  const network: string[] = []
  await page.route('https://**/*', (r) => {
    network.push(r.request().url())
    return r.abort()
  })
  await page.evaluate(async () => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    const data = await (await fetch('/examples/插图/湖上.webp')).arrayBuffer()
    let count = 0
    simulate('fetch_remote_image', async () => {
      document.body.dataset.count = String(++count)
      return new Blob(['image/webp\n', data]).arrayBuffer()
    })
  })
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('![预览](' + remote + ')\n\n下一段')
  await expect(image(page)).toHaveClass(/qy-image-error/)
  await action(page, '加载这张网络图片')
  await click(page, '取消')
  await expect(page.locator('body')).not.toHaveAttribute('data-count')
  await action(page, '加载这张网络图片')
  await click(page, '加载图片')
  await expect(image(page).locator('img')).toBeVisible()
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+e')
  await expect(image(page).locator('img')).toBeVisible()
  await page.keyboard.press('Control+Tab')
  await page.keyboard.press('Control+Tab')
  await expect(image(page)).toHaveClass(/qy-image-error/)
  await expect(page.locator('body')).toHaveAttribute('data-count', '1')
  expect(network).toEqual([])
})
test('while a delayed upload is running, a subsequent edit wins', async ({ page }) => {
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '图片', exact: true }).click()
  await page.getByLabel('上传服务').selectOption('multipart')
  await page.getByLabel('上传地址').fill('https://upload.example.com/v1')
  await page.getByLabel('返回链接路径').fill('data.link')
  await page.keyboard.press('Escape')
  await page.evaluate(async (url) => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate(
      'upload_image',
      ({ request }: any) =>
        new Promise((resolve) => {
          if (request.kind !== 'multipart' || request.urlPath !== 'data.link') throw Error('Bad request')
          document.body.dataset.upload = 'running'
          document.addEventListener('release', () => resolve({ url }), { once: true })
        }),
    )
  }, remote)
  await action(page, '上传至图床')
  await click(page, '确认上传')
  await expect(page.locator('body')).toHaveAttribute('data-upload', 'running')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('编校')
  await page.evaluate(() => document.dispatchEvent(new Event('release')))
  await expect(page.getByLabel('图片链接')).toHaveValue(remote)
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-content')).toContainText('编校')
  await expect(image(page)).toHaveAttribute('data-qy-src', '插图/湖上.webp')
})
test('delayed import never replaces text typed after the request', async ({ page }) => {
  await page.evaluate(async () => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate(
      'pick_image',
      () =>
        new Promise((resolve) => {
          document.body.dataset.picker = 'ready'
          document.addEventListener('picked', () => resolve('data:image/png;base64,aA=='), {
            once: true,
          })
        }),
    )
    simulate('save_image', () => {
      document.body.dataset.leak = 'yes'
      return 'assets/a.png'
    })
  })
  await page.keyboard.press('Control+Home')
  await click(page, '插入图片')
  await expect(page.locator('body')).toHaveAttribute('data-picker', 'ready')
  await page.locator('.cm-content').focus()
  await page.keyboard.insertText('更新')
  await page.evaluate(() => document.dispatchEvent(new Event('picked')))
  await expect(page.locator('.toast')).toContainText('选区已变化')
  await expect(page.locator('.cm-content')).toContainText('更新')
  await expect(page.locator('body')).not.toHaveAttribute('data-leak')
})

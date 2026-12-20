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
async function mockRemote(
  page: Page,
  mode: 'normal' | 'offline' | 'slow' | 'transient' | 'retry' = 'normal',
) {
  await page.evaluate(async (mode) => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    const data = await (await fetch('/examples/插图/湖上.webp')).arrayBuffer()
    let calls = 0
    simulate('fetch_remote_image', async ({ url }: { url: string }) => {
      document.body.dataset.count = String(++calls)
      document.body.dataset.remote = url
      if (calls <= (mode === 'transient' ? 1 : mode === 'retry' ? 2 : 0)) throw 'PREVIEW_OFFLINE'
      if (calls === 1 && mode === 'offline') throw Error('offline')
      if (mode === 'slow')
        await new Promise((resolve) =>
          document.addEventListener('finish-image', resolve, { once: true }),
        )
      return new Blob(['image/webp\n', data]).arrayBuffer()
    })
  }, mode)
}
const remoteText =
  '![预览](' + remote + ')\n\n| 名称 | 预览 |\n| --- | --- |\n| 湖 | ![表格](' + remote + ') |\n\n下一段'

async function toggleImages(page: Page, enabled: boolean) {
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: '图片', exact: true }).click()
  await page.getByLabel('自动加载网络图片').setChecked(enabled)
  await page.keyboard.press('Escape')
}

test('HTTPS previews load once for body and table, reuse on redisplay and expire on tab change', async ({
  page,
}) => {
  const network: string[] = []
  await page.route('https://**/*', (r) => {
    network.push(r.request().url())
    return r.abort()
  })
  await mockRemote(page)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText(remoteText)
  const loaded = page.locator('.qy-image img[src^="blob:"]')
  await expect(loaded).toHaveCount(2)
  await expect(loaded.last()).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-remote', remote)
  expect(
    await loaded.evaluateAll((imgs) => new Set(imgs.map((el) => el.getAttribute('src'))).size),
  ).toBe(1)
  await page.keyboard.press('Control+/')
  await expect(page.locator('.cm-line')).toHaveText(remoteText.split('\n'))
  await page.keyboard.press('Control+/')
  await expect(loaded).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-count', '1')
  await page.keyboard.press('Control+Tab')
  await page.keyboard.press('Control+Tab')
  await expect(loaded).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-count', '2')
  expect(network).toEqual([])
})

test('disabling remote images discards in-flight data and survives restart', async ({ page }) => {
  await mockRemote(page, 'slow')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText(remoteText)
  await expect(page.locator('body')).toHaveAttribute('data-count', '1')
  await toggleImages(page, false)
  await page.evaluate(() => document.dispatchEvent(new Event('finish-image')))
  await expect(page.locator('.qy-image-error')).toHaveCount(2)
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('settings') || '{}').autoLoadImages === false,
  )
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await mockRemote(page)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText(remoteText)
  await expect(page.locator('.qy-image-error')).toHaveCount(2)
  await expect(page.locator('body')).not.toHaveAttribute('data-count')
  await toggleImages(page, true)
  await expect(page.locator('.qy-image img[src^="blob:"]')).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-count', '1')
})

test('a temporary network interruption recovers once for both image locations', async ({ page }) => {
  await mockRemote(page, 'transient')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText(remoteText)
  await expect(page.locator('.qy-image img[src^="blob:"]')).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-count', '2')
})

test('previews stop after one retry, then recover when connectivity returns', async ({ page }) => {
  await mockRemote(page, 'retry')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText(remoteText)
  await expect(page.locator('.qy-image-error')).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-count', '2')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.locator('.qy-image img[src^="blob:"]')).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-count', '3')
  const src = await image(page).locator('img').getAttribute('src')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(image(page).locator('img')).toHaveAttribute('src', src!)
  await expect(page.locator('body')).toHaveAttribute('data-count', '3')
})

test('switching documents cancels a scheduled network retry', async ({ page }) => {
  await mockRemote(page, 'transient')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText(remoteText)
  await expect(page.locator('body')).toHaveAttribute('data-count', '1')
  await page.keyboard.press('Control+Tab')
  await expect(image(page)).toHaveAttribute('data-qy-src', '插图/湖上.webp')
  await page.waitForTimeout(900)
  await expect(page.locator('body')).toHaveAttribute('data-count', '1')
})

test('offline previews can retry without editing the document', async ({ page }) => {
  await mockRemote(page, 'offline')
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('![湖](' + remote + ')\n\nEnd')
  await expect(image(page)).toHaveClass(/qy-image-error/)
  await action(page, '重新加载图片')
  await expect(image(page).locator('img[src^="blob:"]')).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-count', '2')
})

test('HTTP, credentials, local targets and code examples never request a preview', async ({ page }) => {
  await mockRemote(page)
  await page.keyboard.press('Control+n')
  const disallowed = [
    'http://example.com/a.png',
    'https://127.1/a.png',
    'https://usr@cdn.example.com/a.png',
    'https://localhost/a.png',
  ]
  const doc =
    disallowed.map((src) => '![x](' + src + ')').join('\n\n') +
    '\n\n~~~md\n![sample](' +
    remote +
    ')\n~~~\n\nEnd'
  await page.keyboard.insertText(doc)
  await expect(page.locator('.qy-image-error')).toHaveCount(disallowed.length)
  await expect(page.locator('body')).not.toHaveAttribute('data-count')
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

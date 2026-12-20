import { test, expect, type Page } from '@playwright/test'

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const start = async (page: Page) => {
  await page.keyboard.press('Control+Shift+j')
  await expect(page.getByRole('dialog', { name: '发稿检查' })).toBeVisible()
  await expect(page.locator('.audit-list')).toBeVisible({ timeout: 12000 })
}
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
})
test('bundle only referenced images, keep an untouched document and handle cancellation', async ({
  page,
}) => {
  await page.evaluate(async () => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate('export_bundle', ({ request }: any) => {
      document.body.dataset.exported = JSON.stringify(request)
      return document.body.dataset.second ? 'out.zip' : null
    })
  })
  await start(page)
  await expect(page.locator('.audit-clear')).toBeVisible()
  await btn(page, '连图打包').click()
  await expect(page.locator('.audit-file')).toHaveCount(2)
  await expect(page.locator('.audit-file').last()).toContainText('assets/image-001.webp')
  await btn(page, '保存 ZIP').click()
  await expect(page.locator('body')).toHaveAttribute('data-exported', /image-001/)
  await expect(btn(page, '保存 ZIP')).toBeEnabled()
  const data = await page.evaluate(() => {
    document.body.dataset.second = 'yes'
    return JSON.parse(document.body.dataset.exported!)
  })
  expect(data.text).toContain('](assets/image-001.webp)')
  expect(data.assets).toEqual([{ src: '插图/湖上.webp', name: 'image-001.webp' }])
  expect(data.locale).toBe('zh-CN')
  expect(data.name).toBe('湖上清晨.zip')
  await btn(page, '保存 ZIP').click()
  await expect(page.locator('.toast')).toContainText('out.zip')
  await expect(page.locator('.qy-image')).toHaveAttribute('data-qy-src', '插图/湖上.webp')
  await expect(page.locator('#state')).toHaveText('已保存')
})
test('reports broken images, renders valid charts, diagnoses invalid charts and jumps to the actual source', async ({
  page,
}) => {
  const network: string[] = []
  await page.route('https://**/*', (route) => {
    network.push(route.request().url())
    return route.abort()
  })
  await page.keyboard.press('Control+n')
  const draft = [
    '# One',
    '',
    '### Two',
    '',
    '[hop](#Missing)',
    '',
    '![x](gone.png)',
    '',
    '![](https://cdn.example.com/p.jpg?token=SECRET)',
    '',
    '```mermaid',
    'flowchart LR',
    'A-->B',
    '```',
    '',
    '```mermaid',
    'flowchart LR',
    'A-->',
    '```',
    '',
  ].join('\n')
  await page.keyboard.insertText(draft)
  await start(page)
  await expect(page.locator('.audit-issue').filter({ hasText: '图表无法渲染' })).toHaveCount(1)
  await expect(page.locator('.audit-list')).not.toContainText('SECRET')
  await expect(page.locator('.audit-list')).toContainText('找不到对应标题')
  await expect(page.locator('.audit-list')).toContainText('本地文件缺失')
  await btn(page, '连图打包').click()
  await expect(page.locator('.audit-file')).toHaveCount(1)
  await btn(page, '保存 ZIP').click()
  await expect(page.getByRole('dialog', { name: '仍要打包？' })).toBeVisible()
  await btn(page, '取消').click()
  await btn(page, '检查结果').click()
  await page.locator('.audit-issue').filter({ hasText: '找不到对应标题' }).click()
  await expect(page.locator('.preflight')).toHaveCount(0)
  await expect(page.locator('.position')).toContainText('行 5')
  expect(network).toEqual([])
})
test('fix a broken relative image and undo the relink in one step', async ({ page }) => {
  await page.evaluate(async () => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate('pick_image', () => 'data:image/webp;base64,dGVzdA==')
    simulate('save_image', () => '插图/湖上.webp')
  })
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('![a](missing.png "credit")\n\nend')
  await start(page)
  await btn(page, '重新选择图片').click()
  await expect(page.locator('.qy-image img')).toBeVisible()
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+e')
  await expect(page.locator('.cm-content')).toContainText('![a](missing.png "credit")')
})
test('open and cancel the check while native file probing is delayed', async ({ page }) => {
  await page.evaluate(async () => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate(
      'check_asset',
      () =>
        new Promise((resolve) => {
          document.body.dataset.waiting = 'yes'
          document.addEventListener('release', () => resolve({ ok: true, extension: 'webp' }), {
            once: true,
          })
        }),
    )
  })
  await btn(page, '导出').click()
  await page.getByRole('menuitem', { name: '发稿检查' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-waiting', 'yes')
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.dispatchEvent(new Event('release')))
  await expect(page.locator('.preflight')).toHaveCount(0)
  await expect(page.locator('.toast.error')).toHaveCount(0)
  await page.keyboard.press('Control+n')
  await page.keyboard.insertText('正常写作')
  await expect(page.locator('.cm-content')).toHaveText('正常写作')
})

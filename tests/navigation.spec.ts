import { expect, test, type Page } from '@playwright/test'

type NativeSimulation = typeof globalThis & {
  testImageHandlers: Map<string, (args: Record<string, unknown>) => unknown>
  reads: string[]
  saved: string[]
  releaseReads: (() => void)[]
  writes?: { text: string; version: string }[]
  releaseWrite?: () => void
  pending?: string
}
const docs = ['D:/书稿/a.md', 'D:/书稿/b.md']

// Simulate only the native IO boundary, including a drive that never responds.
// The tab strip, editor, focus, key handling and settings persistence are real.
async function visit(page: Page, blocked = '') {
  await page.addInitScript(
    ({ paths, blocked }) => {
      const app = globalThis as NativeSimulation
      app.testImageHandlers = new Map()
      app.reads = []
      app.saved = []
      app.releaseReads = []
      localStorage.setItem(
        'settings',
        JSON.stringify({
          language: 'zh-CN',
          initialized: true,
          restore: true,
          autosave: true,
          root: blocked === 'list_folder' ? 'D:/书稿' : '',
          opened: paths,
          active: paths[0],
          rememberPosition: true,
          positions: [],
        }),
      )
      if (blocked)
        app.testImageHandlers.set(blocked, () => {
          app.pending = blocked
          return new Promise(() => {})
        })
      app.testImageHandlers.set('read_file', async ({ path }) => {
        app.reads.push(String(path))
        if (path === paths[1]) await new Promise<void>((resolve) => app.releaseReads.push(resolve))
        return {
          path,
          version: 'v1',
          text: path === paths[1] ? '乙稿内容' : '甲稿内容',
          eol: 'LF',
          bom: false,
          modified: 100,
        }
      })
      app.testImageHandlers.set('save_file', ({ path }) => {
        app.saved.push(String(path))
        return { path, version: 'v2' }
      })
    },
    { paths: docs, blocked },
  )
  await page.goto('/')
}

test('a saved zero caret opens below properties without changing the file or scroll position', async ({
  page,
}) => {
  await page.addInitScript((path) => {
    const point = { anchor: 0, head: 0, top: 0, offset: 0, atStart: true }
    localStorage.setItem(
      'settings',
      JSON.stringify({
        language: 'en',
        initialized: true,
        restore: true,
        rememberPosition: true,
        active: path,
        opened: [path],
        positions: [{ path, version: 'v1', point }],
      }),
    )
    const app = globalThis as NativeSimulation
    app.testImageHandlers = new Map()
    app.testImageHandlers.set('read_file', () => ({
      path,
      version: 'v1',
      text: '---\ntitle: Lake\n---\n\n# Morning\n' + 'Daylight.\n\n'.repeat(600),
      eol: 'LF',
      bom: false,
      modified: 100,
    }))
  }, docs[0])
  await page.goto('/')
  await expect(page.locator('.cm-content')).toBeFocused()
  await expect(page.locator('.qy-metadata')).toHaveText('Document properties')
  await expect(page.locator('.cm-scroller')).toHaveJSProperty('scrollTop', 0)
  await expect(page.locator('.tab.current .dirty')).toHaveCount(0)
  await page.keyboard.insertText('First line')
  await expect(page.locator('.qy-metadata')).toBeVisible()
  await expect(page.locator('.cm-content')).toContainText('First line')
})

test('a pending tab never sends keystrokes to the outgoing document, even after cancel and retry', async ({
  page,
}) => {
  await visit(page)
  const editor = page.locator('.cm-content')
  const docB = page.locator('.tab').filter({ hasText: /^b$/ })
  await expect(editor).toHaveText('甲稿内容')
  await editor.click()
  await docB.click()
  await expect(page.locator('.navigation-wait')).toContainText('b.md')
  await expect(page.locator('#page')).toHaveJSProperty('inert', true)
  await page.keyboard.insertText('不应写入')
  await page.keyboard.press('Control+s')
  await page.keyboard.press('Escape')
  await expect(page.locator('#page')).toHaveJSProperty('inert', false)
  await expect(page.locator('.navigation-wait')).toHaveCount(0)
  await expect(page.locator('.tab.current')).toHaveText('a')
  await expect(editor).toHaveText('甲稿内容')
  await expect(docB).toHaveClass(/deferred/)
  await expect(editor).toBeFocused()
  await docB.click()
  await page.waitForFunction(() => (globalThis as NativeSimulation).releaseReads.length === 2)
  await page.evaluate(() => (globalThis as NativeSimulation).releaseReads[1]())
  await expect(editor).toHaveText('乙稿内容')
  await page.keyboard.insertText('第二次打开')
  await expect(editor).toContainText('第二次打开')
  await page.evaluate(() => (globalThis as NativeSimulation).releaseReads[0]())
  await page.keyboard.press('Control+s')
  await expect.poll(() => page.evaluate(() => (globalThis as NativeSimulation).saved)).toEqual([docs[1]])
  await page.locator('.tab').filter({ hasText: /^a$/ }).click()
  await expect(editor).toHaveText('甲稿内容')
  await docB.click()
  await expect(editor).toContainText('第二次打开')
  await page.keyboard.press('Control+z')
  await expect(editor).toHaveText('乙稿内容')
})

for (const blocked of ['launch_files', 'list_folder']) {
  test(
    'skipping a stalled ' + blocked + ' preserves the workspace and leaves a usable editor',
    async ({ page }) => {
      await visit(page, blocked)
      await page.waitForFunction((name) => (globalThis as NativeSimulation).pending === name, blocked)
      await page.getByRole('button', { name: '跳过恢复' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
      await expect(page.locator('.loading')).toHaveCount(0)
      await expect(page.locator('.tab.deferred')).toHaveCount(2)
      const editor = page.locator('.cm-content')
      await editor.click()
      await page.keyboard.insertText('继续写作')
      await expect(editor).toHaveText('继续写作')
      await expect
        .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('settings') || '{}')))
        .toMatchObject({
          active: docs[0],
          opened: docs,
          root: blocked === 'list_folder' ? 'D:/书稿' : '',
          theme: expect.any(String),
        })
      expect(await page.evaluate(() => (globalThis as NativeSimulation).reads)).toEqual([])
    },
  )
}

test('a blocked save on close resumes input and a second save uses the returned disk version', async ({
  page,
}) => {
  await visit(page)
  const editor = page.locator('.cm-content')
  await expect(editor).toHaveText('甲稿内容')
  await page.evaluate(() => {
    const app = globalThis as NativeSimulation
    const writes = (app.writes = [] as NonNullable<NativeSimulation['writes']>)
    app.testImageHandlers.set('save_file', async ({ path, text, version }) => {
      writes.push({ text: String(text), version: String(version) })
      const n = writes.length
      if (n === 1)
        await new Promise<void>((resolve) => {
          app.releaseWrite = resolve
        })
      return { path, version: 'v' + (n + 1) }
    })
  })
  await editor.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('新段落')
  await page.keyboard.press('Control+w')
  await page.locator('dialog[open]').getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('#state')).toHaveText('正在保存')
  await expect(page.locator('#workspace')).toHaveJSProperty('inert', false)
  await expect(page.locator('.tab.current')).toHaveText('a')
  await editor.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText('继续输入')
  await page.keyboard.press('Control+s')
  expect(await page.evaluate(() => (globalThis as NativeSimulation).writes)).toHaveLength(1)
  await page.evaluate(() => (globalThis as NativeSimulation).releaseWrite!())
  await expect(page.locator('#state')).toHaveText('已保存')
  expect(await page.evaluate(() => (globalThis as NativeSimulation).writes)).toEqual([
    { text: '甲稿内容新段落', version: 'v1' },
    { text: '甲稿内容新段落继续输入', version: 'v2' },
  ])
  await expect(editor).toHaveText('甲稿内容新段落继续输入')
})

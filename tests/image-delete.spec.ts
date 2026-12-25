import { expect, test, type Page } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'
import { compositionDriver } from './editor.ime'

declare global {
  interface Window {
    imageEditor: MarkdownEditor
  }
}

const picture = '插图/湖上.webp'
const markup = '![图片](' + picture + ')'
const image = (page: Page) => page.locator('.qy-image')
const text = (page: Page) => page.evaluate(() => window.imageEditor.text)

async function start(page: Page, doc: string, pos: number) {
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(
    '<!doctype html><link rel="stylesheet" href="/src/app.css"><div id="host" style="height:100vh"></div>',
  )
  await page.evaluate(
    async ({ doc, pos }) => {
      const mod: typeof import('../src/editor') = await import('/src/editor/index.ts' as string)
      const editor = new mod.MarkdownEditor(document.querySelector('#host')!, { text: doc })
      window.imageEditor = editor
      editor.goTo(pos)
    },
    { doc, pos },
  )
}

async function openArticle(page: Page, content: string) {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.evaluate(async (src) => {
    const { simulate } = await import('/tests/devHost.ts' as string)
    simulate('pick_image', () => 'data:image/png;base64,c2FtcGxl')
    simulate('save_image', () => src)
  }, picture)
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(content)
  await expect(image(page)).toHaveCount(0)
}

async function checkArticle(page: Page, content: string) {
  await page.keyboard.press('Control+/')
  await expect(page.locator('.qy-source .cm-line')).toHaveText(content.split('\n'))
  await page.keyboard.press('Control+/')
}

test('toolbar insertion and immediate Backspace remove only the picture and its generated spacing', async ({
  page,
}) => {
  const before = '开篇\n\n左🌲'
  await openArticle(page, before + '右')
  await page.keyboard.press('ArrowLeft')
  await page.locator('#toolbar .fmt-image').click()
  await expect(image(page).locator('img')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(image(page)).toHaveCount(0)
  await checkArticle(page, before + '右')
  await page.keyboard.press('Control+z')
  await expect(image(page)).toHaveCount(1)
  await checkArticle(page, before + '\n\n' + markup + '\n\n右')
  await page.keyboard.press('Control+Shift+z')
  await checkArticle(page, before + '右')
  await page.keyboard.insertText('中')
  await checkArticle(page, before + '中右')
})

test('a pasted file at the end of a paragraph can be erased again after undo', async ({ page }) => {
  await openArticle(page, '前文')
  await page.locator('.cm-content').evaluate((dom) => {
    const files = new DataTransfer()
    files.items.add(new File(['data'], 'paste.png', { type: 'image/png' }))
    dom.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: files }),
    )
  })
  await expect(image(page)).toHaveCount(1)
  await page.keyboard.press('Backspace')
  await expect(image(page)).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(image(page)).toHaveCount(1)
  await page.keyboard.press('Backspace')
  await checkArticle(page, '前文')
})

test('Backspace immediately after a cell insertion keeps neighboring text, escaped pipes and table structure', async ({
  page,
}) => {
  const grid = '| A | B |\n| --- | --- |\n| 甲\\|乙🌳 | 说明 |'
  await openArticle(page, '前文\n\n' + grid + '\n\n后文')
  const cell = page.locator('.qy-table td').first()
  await cell.click()
  await cell.locator('textarea').evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3))
  await page.locator('#toolbar .fmt-image').click()
  await expect(cell.locator('img')).toBeVisible()
  await page.keyboard.press('Backspace')
  await expect(cell).toHaveText('甲|乙🌳')
  await checkArticle(page, '前文\n\n' + grid + '\n\n后文')
  await page.keyboard.press('Control+z')
  await expect(cell.locator('img')).toBeVisible()
  await page.keyboard.press('Control+Shift+z')
  await expect(cell).toHaveText('甲|乙🌳')
})

test('clicking a picture in a mixed cell selects just its markup for native editing', async ({
  page,
}) => {
  const grid = '| A | B |\n| --- | --- |\n| 甲\\|乙![雪\\|山][ref]尾 | 说明 |'
  const doc = '前文\n\n' + grid + '\n\n[ref]: ' + picture
  await start(page, doc, 0)
  await image(page).click()
  const field = page.locator('.qy-table textarea')
  await expect(field).toHaveValue('甲|乙![雪|山][ref]尾')
  await page.keyboard.press('Delete')
  await expect(field).toHaveValue('甲|乙尾')
  expect(await text(page)).toBe(doc.replace('![雪\\|山][ref]', ''))
  await page.keyboard.press('Control+z')
  expect(await text(page)).toBe(doc)
})

test('adjacent images delete one at a time, preserving reference definitions and author whitespace', async ({
  page,
}) => {
  const left = '首行\n\n\n🌳'
  const first = '![雪](<图 集/a(b).png> "Title")'
  const second = '![山][alias]'
  const right = '尾声\n\n[alias]: lake.webp'
  const doc = left + first + second + right
  await start(page, doc, left.length + first.length)
  await expect(image(page)).toHaveCount(2)
  await page.keyboard.press('Delete')
  expect(await text(page)).toBe(left + first + right)
  await page.keyboard.press('Backspace')
  expect(await text(page)).toBe(left + right)
  await page.keyboard.press('Control+z')
  expect(await text(page)).toBe(left + first + right)
  await page.keyboard.press('Control+z')
  expect(await text(page)).toBe(doc)
})

test('delete only rendered images, including failed previews and native input events', async ({
  page,
}) => {
  await start(page, markup, markup.length)
  await expect(page.locator('.qy-image-error')).toBeVisible()
  await page.evaluate(() => window.imageEditor.configure({ readOnly: true }))
  await page.keyboard.press('Backspace')
  expect(await text(page)).toBe(markup)
  await page.evaluate(() => window.imageEditor.configure({ readOnly: false }))
  const erased = await page.locator('.cm-content').evaluate((dom) => {
    const event = new InputEvent('beforeinput', {
      inputType: 'deleteContentBackward',
      cancelable: true,
      bubbles: true,
    })
    return !dom.dispatchEvent(event)
  })
  expect(erased).toBe(true)
  expect(await text(page)).toBe('')
  await page.keyboard.press('Control+z')
  expect(await text(page)).toBe(markup)
  await page.evaluate(() => window.imageEditor.configure({ source: true }))
  await page.keyboard.press('Backspace')
  expect(await text(page)).toBe(markup.slice(0, -1))
})

test('clicking an image still allows character editing, as do literal Markdown and unresolved aliases', async ({
  page,
}) => {
  await start(page, markup, markup.length)
  await image(page).click()
  await page.keyboard.press('Delete')
  expect(await text(page)).toBe(markup.replace('插图', '图'))
  for (const [before, after] of [
    ['![missing][ref]', '![missing][ref'],
    ['~~~md\n' + markup, '~~~md\n' + markup.slice(0, -1)],
    ['[链接](url)', '[链接](url'],
    ['\\' + markup, '\\' + markup.slice(0, -1)],
  ]) {
    await page.evaluate((doc) => window.imageEditor.setText(doc, doc.length), before)
    await page.locator('.cm-content').focus()
    await page.keyboard.press('Backspace')
    expect(await text(page)).toBe(after)
  }
})

test('IME preedit Backspace and deletion of an adjacent selection preserve the image', async ({
  page,
}) => {
  await start(page, markup + '文字', markup.length)
  const driver = await compositionDriver(page)
  await driver.candidate('shi')
  await driver.processKey('Backspace', true)
  await driver.processKey('Backspace', false)
  await driver.candidate('sh')
  await driver.commit('时')
  await expect.poll(() => text(page)).toBe(markup + '时文字')
  await page.evaluate((pos) => window.imageEditor.goTo(pos, pos + 1), markup.length)
  await page.keyboard.press('Backspace')
  expect(await text(page)).toBe(markup + '文字')
  await page.keyboard.press('Backspace')
  expect(await text(page)).toBe('文字')
})

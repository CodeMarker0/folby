import { expect, test, type Page } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'
import { compositionDriver } from './editor.ime'

declare global {
  interface Window {
    lineEditor: MarkdownEditor
    lineUpdates: string[]
  }
}
const fence = '```'
const numbers = (page: Page) =>
  page
    .locator('[data-qy-code-line]')
    .evaluateAll((rows) => rows.map((e) => Number(e.getAttribute('data-qy-code-line'))))
const raw = (page: Page) => page.evaluate(() => window.lineEditor.text)
const caret = (page: Page) => page.evaluate(() => window.lineEditor.selection.from)
const jump = (page: Page, pos: number) => page.evaluate((pos) => window.lineEditor.goTo(pos), pos)
const load = (page: Page, text = '', pos = text.length) =>
  page.evaluate(
    ({ text, pos }) => {
      const ed = window.lineEditor
      ed.setText(text, pos)
      ed.focus()
      let previous = ed.view.state.doc
      window.lineUpdates = []
      ed.configure({
        onChange(value, delta) {
          if (
            !delta ||
            !delta.apply(previous).eq(ed.view.state.doc) ||
            value !== ed.view.state.doc.toString()
          )
            throw new Error('Fence delta mismatch')
          previous = ed.view.state.doc
          window.lineUpdates.push(value)
        },
      })
    },
    { text, pos },
  )

let errors: string[]
test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /CodeMirror|RangeError|TypeError|Fence delta/.test(msg.text()))
      errors.push(msg.text())
  })
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, () => {})
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(`<!doctype html><meta charset="utf-8"><html lang="zh-CN">
    <link rel="icon" href="data:,">
    <style>html,body,#root{margin:0;height:100%}:root{--font-body:system-ui;--font-size:17px;--font-mono:monospace;--line-height:1.85;--paper-width:720px;--text:#222;--muted:#666;--accent:#d55436;--border:#ddd;--bg:#fff}</style>
    <body><div id="root"></div></body></html>`)
  await page.evaluate(async () => {
    const path = '/src/editor/index.ts'
    const mod: typeof import('../src/editor') = await import(path)
    window.lineEditor = new mod.MarkdownEditor(document.getElementById('root')!)
  })
})
test.afterEach(() => expect(errors).toEqual([]))

test('numbers restart for each block, include empty lines and never change clipboard or source text', async ({
  page,
}) => {
  const wrapped = '换行'.repeat(75)
  const sample = '正文\n\n~~~js\n1\n\n' + wrapped + '\n4\n~~~\n\n```\n一\n二\n```\n'
  await load(page, sample, 0)
  await expect.poll(() => numbers(page)).toEqual([1, 2, 3, 4, 1, 2])
  const first = page.locator('[data-qy-code-line]').first()
  expect(await first.evaluate((el) => getComputedStyle(el, '::before').content)).toContain('1')
  const tall = await page.locator('[data-qy-code-line="3"]').boundingBox()
  expect(tall!.height).toBeGreaterThan(48)
  const copied = await page.evaluate(() => {
    const ed = window.lineEditor
    ed.goTo(0, ed.text.length)
    const clipboardData = new DataTransfer()
    ed.view.contentDOM.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
    )
    ed.configure({ source: true })
    return clipboardData.getData('text/plain').replace(/\r\n/g, '\n')
  })
  expect(copied).toBe(sample)
  await expect.poll(() => numbers(page)).toEqual([])
  await expect(page.locator('.cm-lineNumbers')).toBeVisible()
  await page.evaluate(() => window.lineEditor.configure({ source: false }))
  expect(await raw(page)).toBe(sample)
  await expect.poll(() => numbers(page)).toEqual([1, 2, 3, 4, 1, 2])
})

test('clicking below a block and keyboard navigation always resume outside the closing marker', async ({
  page,
}) => {
  for (const method of ['auto', 'button', 'previous'])
    for (const key of ['ArrowDown', 'ArrowRight', 'Control+End', 'click']) {
      const start = (method === 'button' ? fence : fence + 'rust') + '\nfn main() {}\n' + fence
      if (method === 'previous') {
        await load(page, start, start.lastIndexOf('\n'))
      } else {
        await load(page)
        if (method === 'button') await page.evaluate(() => window.lineEditor.command('codeBlock'))
        else {
          await page.keyboard.type(fence + 'rust')
          await page.keyboard.press('Enter')
        }
        await page.keyboard.insertText('fn main() {}')
      }
      if (key === 'click') {
        const rect = await page.locator('.qy-code-close').boundingBox()
        await page.mouse.click(rect!.x + 60, rect!.y + rect!.height + 56)
      } else await page.keyboard.press(key)
      const before = method === 'previous' ? start : start + '\n'
      expect(await raw(page), method + key).toBe(before)
      expect(await caret(page), method + key).toBe(before.length)
      await page.keyboard.insertText('续写')
      expect(await raw(page), method + key).toBe(start + '\n续写')
      await expect.poll(() => numbers(page)).toEqual([1])
      await page.keyboard.press('Control+z')
      expect(await raw(page), method + key).toBe(before)
    }
})

test('manually closing a fence reuses the generated exit line and does not stack newlines', async ({
  page,
}) => {
  for (const opening of ['```js', '~~~rust', '  ``` py']) {
    const marker = opening.includes('~') ? '~~~' : '```'
    const indent = opening.startsWith('  ') ? '  ' : ''
    const sample = opening + '\n' + indent + '代码\n' + indent + marker + '\n'
    await load(page)
    await page.keyboard.type(opening)
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('代码')
    await page.keyboard.press('Enter')
    await page.keyboard.type(marker)
    expect(await raw(page)).toBe(sample)
    await page.keyboard.press('Enter')
    expect(await raw(page)).toBe(sample)
    await page.keyboard.insertText('后文')
    expect(await raw(page)).toBe(sample + '后文')
  }
  await load(page, '~~~md\n已有行\n')
  await page.keyboard.type('~~~')
  expect(await raw(page)).toBe('~~~md\n已有行\n~~~\n')
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('完成')
  expect(await raw(page)).toBe('~~~md\n已有行\n~~~\n完成')
})

test('an existing final fence stays clean through IME cancellation and a one-step commit undo', async ({
  page,
}) => {
  const original = '正文\n\n~~~js\nlet n = 1\n~~~'
  await load(page, original, 0)
  await page.keyboard.press('Control+End')
  const ime = await compositionDriver(page)
  await ime.candidate('cancel')
  await ime.candidate('')
  expect(await raw(page)).toBe(original)
  expect(await page.evaluate(() => window.lineUpdates)).toEqual([])
  await ime.candidate('n')
  await ime.candidate('ni')
  await ime.candidate('ni hao')
  await ime.commit('你好！')
  expect(await page.evaluate(() => window.lineUpdates)).toEqual([original + '\n你好！'])
  await page.keyboard.press('Control+z')
  expect(await raw(page)).toBe(original)
  await page.keyboard.press('Control+y')
  expect(await raw(page)).toBe(original + '\n你好！')
})

test('arrow keys cross only the hidden marker, never a soft wrap, and return inside', async ({
  page,
}) => {
  const code = '句子'.repeat(130)
  const sample = '~~~\n' + code + '\n~~~\n'
  await load(page, sample, 4)
  await page.keyboard.press('ArrowDown')
  const current = await caret(page)
  expect(current).toBeGreaterThan(4)
  expect(current).toBeLessThan(code.length + 4)
  await jump(page, code.length + 4)
  await page.keyboard.press('ArrowDown')
  expect(await caret(page)).toBe(sample.length)
  await page.keyboard.press('ArrowUp')
  expect(await caret(page)).toBe(code.length + 4)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  expect(await caret(page)).toBe(code.length + 4)
  await page.keyboard.press('Control+Enter')
  expect(await raw(page)).toBe(sample)
})

test('offscreen code keeps true relative numbers; very long logical lines number only once', async ({
  page,
}) => {
  const row = 'const n = 1;\n'
  const prefix = '题目\n\n```js\n'
  const text = prefix + row.repeat(18000) + '```\n'
  await load(page, text, 0)
  for (const line of [17398, 32, 15999]) {
    const pos = prefix.length + (line - 1) * row.length + 1
    await jump(page, pos)
    await expect.poll(() => numbers(page)).toContain(line)
    expect((await numbers(page)).length).toBeLessThan(400)
    await page.keyboard.insertText('字')
    await page.keyboard.press('Control+z')
    expect((await raw(page)) === text).toBe(true)
  }
  const long = '```txt\n' + '中'.repeat(32000) + '\nEND\n```\n'
  await load(page, long, 0)
  await expect.poll(() => numbers(page)).toContain(1)
  expect((await numbers(page)).filter((n) => n === 1)).toHaveLength(1)
  await jump(page, 16888)
  const wrapped = await page.evaluate(() => {
    const view = window.lineEditor.view
    const node = view.domAtPos(view.state.selection.main.head).node
    return Boolean(
      (node.nodeType === 1 ? (node as HTMLElement) : node.parentElement)
        ?.closest('.cm-line')
        ?.querySelector('.qy-code-continuation'),
    )
  })
  expect(wrapped).toBe(true)
  expect(await raw(page)).toBe(long)
})

test('Mermaid counts source lines while editing and returns to preview with an outside caret', async ({
  page,
}) => {
  await load(page)
  await page.keyboard.type('```mermaid')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('flowchart LR\nA-->B')
  await expect.poll(() => numbers(page)).toEqual([1, 2])
  const doc = '```mermaid\nflowchart LR\nA-->B\n```\n'
  await page.keyboard.press('Escape')
  await expect(page.locator('.qy-diagram')).toBeVisible()
  await expect.poll(() => numbers(page)).toEqual([])
  expect(await caret(page)).toBe(doc.length)
  await page.keyboard.insertText('说明')
  expect(await raw(page)).toBe(doc + '说明')
})

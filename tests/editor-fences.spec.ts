import { expect, test, type Page } from '@playwright/test'
import { compositionDriver } from './editor.ime'

const editor = '.cm-content'
const block = '.qy-code-open'
const toolbar = (page: Page) => page.getByRole('button', { name: '代码块', exact: true })
const key = (page: Page, key: string) => page.keyboard.press(key)
const empty = '```\n\n```\n'

let errors: string[]
test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /CodeMirror|RangeError|TypeError/.test(msg.text()))
      errors.push(msg.text())
  })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await key(page, 'Control+n')
  await expect(page.locator(editor)).toBeFocused()
})
test.afterEach(() => expect(errors).toEqual([]))

async function markdown(page: Page) {
  await key(page, 'Control+Slash')
  const lines = page.locator('.qy-source .cm-content > .cm-line')
  await expect(lines.first()).toBeAttached()
  const text = await lines.evaluateAll((nodes) =>
    nodes.map((n) => (n.querySelector('.cm-placeholder') ? '' : n.textContent)).join('\n'),
  )
  await key(page, 'Control+Slash')
  await expect(page.locator('.qy-live')).toBeVisible()
  return text
}

async function clean(page: Page) {
  await expect(page.locator('.qy-code, .qy-code-header, .qy-diagram')).toHaveCount(0)
  await expect(page.locator(editor)).toBeFocused()
}

for (const erase of ['Backspace', 'Delete']) {
  test(
    'toolbar code: ' + erase + ' character by character leaves no second language box',
    async ({ page }) => {
      await toolbar(page).click()
      await expect(page.locator(block)).toHaveCount(1)
      // Keep this deletion burst inside CodeMirror's 500 ms undo window.
      await page.clock.setFixedTime(new Date())
      await page.keyboard.type('abc')
      if (erase === 'Delete') await key(page, 'Home')
      for (const expected of erase === 'Delete' ? ['bc', 'c', ''] : ['ab', 'a', '']) {
        await key(page, erase)
        await expect(page.locator(block)).toHaveCount(1)
        await expect(page.locator('.qy-code:not(.qy-code-open,.qy-code-close)')).toHaveText(expected)
      }
      await key(page, erase)
      await clean(page)
      expect(await markdown(page)).toBe('')
      await key(page, 'Control+z')
      expect(await markdown(page)).toBe(empty)
      await key(page, 'Control+z')
      expect(await markdown(page)).toBe(empty.replace('\n\n', '\nabc\n'))
      await key(page, 'Control+Shift+z')
      await key(page, 'Control+Shift+z')
      await clean(page)
      await page.keyboard.insertText('从这里重新开始。')
      expect(await markdown(page)).toBe('从这里重新开始。')
    },
  )
}

test('a pause between deletions keeps separate undo steps', async ({ page }) => {
  const now = Date.now()
  await page.clock.setFixedTime(now)
  await toolbar(page).click()
  await page.keyboard.type('abc')
  await key(page, 'Home')
  await key(page, 'Delete')
  await page.clock.setFixedTime(now + 800)
  await key(page, 'Delete')
  await key(page, 'Control+z')
  expect(await markdown(page)).toBe(empty.replace('\n\n', '\nbc\n'))
  await key(page, 'Control+z')
  expect(await markdown(page)).toBe(empty.replace('\n\n', '\nabc\n'))
})

test('repeated toolbar insertion toggles the pair and redo restores an editable body', async ({
  page,
}) => {
  await page.keyboard.insertText('上段\n\n下段')
  await key(page, 'Control+Home')
  await key(page, 'End')
  await toolbar(page).click()
  await toolbar(page).click()
  expect(await markdown(page)).toBe('上段\n\n下段')
  await clean(page)
  await key(page, 'Control+z')
  await key(page, 'Control+Shift+z')
  await key(page, 'Control+z')
  await page.keyboard.insertText('内容')
  expect(await markdown(page)).toBe('上段\n\n```\n内容\n```\n\n下段')
  await toolbar(page).click()
  await clean(page)
  expect(await markdown(page)).toContain('内容')
})

test('slash insertion and forward deletion keep the original paragraphs and focus', async ({ page }) => {
  await page.keyboard.insertText('前段\n\n\n后段')
  await key(page, 'Control+Home')
  await key(page, 'ArrowDown')
  await page.keyboard.type('/')
  await page.locator('.slash .option').filter({ hasText: '代码块' }).click()
  await expect(page.locator(block)).toHaveCount(1)
  await page.keyboard.type('x')
  await key(page, 'Home')
  await key(page, 'Delete')
  await key(page, 'Delete')
  await clean(page)
  expect(await markdown(page)).toBe('前段\n\n\n后段')
})

test('Enter completes a typed fence, Ctrl+Enter exits and a manually typed closer never duplicates it', async ({
  page,
}) => {
  await page.keyboard.type('```js')
  await key(page, 'Enter')
  await page.keyboard.type('const n = 1')
  await key(page, 'Enter')
  await page.keyboard.type('```')
  await key(page, 'Enter')
  await page.keyboard.insertText('下段')
  await expect(page.locator(block)).toHaveCount(1)
  expect(await markdown(page)).toBe('```js\nconst n = 1\n```\n下段')
  await key(page, 'Control+n')
  await page.keyboard.type('~~~rust')
  await key(page, 'Enter')
  await page.keyboard.type('fn main() {}')
  await key(page, 'Control+Enter')
  await page.keyboard.insertText('继续。')
  expect(await markdown(page)).toBe('~~~rust\nfn main() {}\n~~~\n继续。')
})

test('deleting a language character keeps the pair until the marker itself is removed', async ({
  page,
}) => {
  await page.keyboard.insertText('```ts\n内容\n```\n\n原文')
  await key(page, 'Control+Home')
  await key(page, 'End')
  for (const info of ['t', '']) {
    await key(page, 'Backspace')
    expect(await markdown(page)).toBe('```' + info + '\n内容\n```\n\n原文')
  }
  await key(page, 'Backspace')
  await clean(page)
  expect(await markdown(page)).toBe('内容\n\n原文')
})

test('source mode preserves literal marker editing before a return to live mode', async ({ page }) => {
  await toolbar(page).click()
  await key(page, 'Control+Slash')
  await key(page, 'Backspace')
  await key(page, 'Backspace')
  await expect(page.locator('.qy-source .cm-line').first()).toHaveText('``')
  await key(page, 'Control+z')
  await key(page, 'Control+Slash')
  await expect(page.locator(block)).toHaveCount(1)
  await key(page, 'Backspace')
  await clean(page)
  expect(await markdown(page)).toBe('')
})

test('a Chinese IME candidate can be cancelled and committed before removing an empty block', async ({
  page,
  browserName,
}) => {
  const ime = await compositionDriver(page)
  await toolbar(page).click()
  await ime.candidate('quxiao')
  await ime.candidate('')
  await expect(page.locator(block)).toHaveCount(1)
  await ime.candidate('zhongwen')
  await ime.commit('中文')
  // WebKit reports the confirming key after compositionend. Keep that
  // key separate from the first physical Backspace.
  if (browserName === 'webkit') {
    await ime.processKey('Enter', true)
    await ime.processKey('Enter', false)
  }
  await key(page, 'Backspace')
  await key(page, 'Backspace')
  await key(page, 'Backspace')
  await clean(page)
  await key(page, 'Control+z')
  await key(page, 'Control+z')
  expect(await markdown(page)).toBe('```\n中文\n```\n')
})

async function diagram(page: Page) {
  await page.getByRole('button', { name: '更多格式' }).click()
  await page.getByRole('menuitem', { name: 'Mermaid 图表' }).click()
  await expect(page.locator('.qy-diagram')).toHaveCount(1)
}
test('backspacing a rendered Mermaid card enters its source and removes the frame last', async ({
  page,
}) => {
  await diagram(page)
  await key(page, 'Backspace')
  await expect(page.locator(block)).toHaveCount(1)
  await expect(page.locator('.qy-diagram')).toHaveCount(0)
  for (let step = 0; step < 70 && (await page.locator(block).count()); step++) {
    await key(page, 'Backspace')
    expect(await page.locator(block).count()).toBeLessThanOrEqual(1)
  }
  await clean(page)
  expect(await markdown(page)).toBe('')
  await page.keyboard.insertText('没有残留')
  expect(await markdown(page)).toBe('没有残留')
})

test('Mermaid wraps the selected source, undo restores the draft and redo keeps the preview', async ({
  page,
}) => {
  const sample = 'flowchart LR\n  A[原图] --> B[结果]'
  await page.keyboard.insertText(sample)
  await key(page, 'Control+a')
  await diagram(page)
  expect(await markdown(page)).toBe('```mermaid\n' + sample + '\n```\n')
  await key(page, 'Control+z')
  expect(await markdown(page)).toBe(sample)
  await key(page, 'Control+y')
  await expect(page.locator('.qy-diagram')).toHaveCount(1)
  await page.getByRole('button', { name: '编辑图表代码' }).click()
  await toolbar(page).click()
  await clean(page)
  expect(await markdown(page)).toBe(sample)
})

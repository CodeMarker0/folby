import { expect, test, type Page } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'

declare global {
  interface Window {
    blockEditor: MarkdownEditor
    chooseLocale: typeof import('../src/i18n').setLocale
    copiedCode: string[]
  }
}

const ticks = '\x60\x60\x60'
const body = 'def hello(name):\n    return "Hi " + name'
const doc = '开头\n\n' + ticks + '\n' + body + '\n' + ticks + '\n\n尾声'
const lang = '.qy-code-language'
const popup = '.qy-language-menu'
const inline = '.qy-language-inline'
const source = (page: Page) => page.evaluate(() => window.blockEditor.text)
const sample = (page: Page, text: string, at = 0) =>
  page.evaluate(
    ({ text, at }) => {
      window.blockEditor.setText(text, at)
      window.blockEditor.view.focus()
    },
    { text, at },
  )
const option = (page: Page, name: string) => page.getByRole('option', { name, exact: true })

let errors: string[]
test.beforeEach(async ({ page }) => {
  errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /CodeMirror|TypeError|RangeError/.test(msg.text()))
      errors.push(msg.text())
  })
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, () => {})
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(`<!doctype html><meta charset="utf-8">
    <link rel="icon" href="data:,">
    <style>
      html,body,#editor{margin:0;height:100%}
      :root{--paper-width:720px;--font-size:17px;--line-height:1.85;--font-body:system-ui;
      --font-ui:system-ui;--font-mono:monospace;--text:#252525;--accent:#c35330;
      --border:#ddd;--muted:#767676;--bg:#fff;--hover:#eee}
    </style>
    <div id="editor"></div>`)
  await page.evaluate(async () => {
    const path = '/src/'
    const { MarkdownEditor } = await import(path + 'editor/index.ts')
    window.chooseLocale = (await import(path + 'i18n.ts')).setLocale
    window.blockEditor = new MarkdownEditor(document.querySelector('#editor')!)
    window.copiedCode = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          window.copiedCode.push(text)
        },
      },
    })
  })
})
test.afterEach(() => expect(errors).toEqual([]))

test('selecting a language from the header changes just the token, highlights, copies and undoes', async ({
  page,
}) => {
  await sample(page, doc)
  const header = page.locator(lang)
  await expect(header).toHaveText('纯文本')
  await header.click()
  const field = page.getByRole('combobox')
  await expect(field).toBeFocused()
  await field.fill('py')
  await expect(page.getByRole('option').first()).toHaveAccessibleName('Python')
  await option(page, 'Python').click()
  await expect(page.locator(popup)).toHaveCount(0)
  const next = doc.replace(ticks, ticks + 'python')
  expect(await source(page)).toBe(next)
  await expect(header).toHaveText('Python')
  await expect(page.locator('.qy-code .qy-token-keyword').first()).toHaveText('def')
  await page.getByRole('button', { name: '复制代码' }).click()
  expect(await page.evaluate(() => window.copiedCode)).toEqual([body])
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
  await expect(page.locator('.qy-code .qy-token-keyword')).toHaveCount(0)
  await page.keyboard.press('Control+Shift+z')
  expect(await source(page)).toBe(next)
  await header.click()
  await option(page, '纯文本').click()
  expect(await source(page)).toBe(doc)
})

for (const sourceMode of [false, true]) {
  test(
    'directly typing a partial fence offers real completions in ' +
      (sourceMode ? 'source' : 'live') +
      ' mode',
    async ({ page }) => {
      await page.evaluate((source) => window.blockEditor.configure({ source }), sourceMode)
      await sample(page, '')
      await page.keyboard.type(ticks)
      await expect(page.locator(popup)).toHaveCount(0)
      await page.keyboard.type('py')
      await expect(option(page, 'Python')).toBeVisible()
      await expect(page.locator('.cm-content')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(option(page, 'Python')).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Enter')
      expect(await source(page)).toBe(ticks + 'python')
      await expect(page.locator(popup)).toHaveCount(0)
      await page.keyboard.press('Control+z')
      expect(await source(page)).toBe(ticks + 'py')
      await page.keyboard.press('Control+Shift+z')
      expect(await source(page)).toBe(ticks + 'python')
      await page.keyboard.press('Enter')
      await page.keyboard.insertText('def run(): pass')
      const expected = ticks + 'python\ndef run(): pass' + (sourceMode ? '' : '\n' + ticks + '\n')
      expect(await source(page)).toBe(expected)
      await expect(page.locator('.qy-token-keyword').first()).toHaveText('def')
    },
  )
}

test('Backspace dismisses completions and deleting a header character by character leaves no ghost UI', async ({
  page,
}) => {
  await sample(page, '')
  await page.keyboard.type(ticks + 'py')
  await expect(page.locator(inline)).toBeVisible()
  for (const remainder of [ticks + 'p', ticks, ticks.slice(1), ticks.slice(2), '']) {
    await page.keyboard.press('Backspace')
    expect(await source(page)).toBe(remainder)
    await expect(page.locator(popup + ', .qy-code-header')).toHaveCount(0)
  }
  await sample(page, '前文\n\n~~~\n\n')
  await expect(page.locator('.qy-code-header')).toHaveCount(0)
  await page.keyboard.type('普通段落')
  await expect(page.locator(popup)).toHaveCount(0)
})

test('typing an alias and pressing Enter preserves the spelling and follows ordinary fence behavior', async ({
  page,
}) => {
  await sample(page, '')
  await page.keyboard.type('~~~py')
  await expect(option(page, 'Python')).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.insertText(body)
  expect(await source(page)).toBe('~~~py\n' + body + '\n~~~\n')
  await expect(page.locator(lang)).toHaveText('Python')
  await expect(page.locator('.qy-code .qy-token-keyword').first()).toHaveText('def')
})

test('Tab, Escape, mouse selection and modifying a pasted block keep focus and padding intact', async ({
  page,
}) => {
  await sample(page, '')
  await page.keyboard.type(ticks + 'ru')
  await expect(option(page, 'Rust')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(inline)).toHaveCount(0)
  expect(await source(page)).toBe(ticks + 'ru')
  await page.keyboard.type('s')
  await page.keyboard.press('Tab')
  expect(await source(page)).toBe(ticks + 'rust')
  await sample(page, '')
  await page.keyboard.type(ticks + 'typ')
  await option(page, 'TypeScript').click()
  expect(await source(page)).toBe(ticks + 'typescript')
  const pasted = '前文\n\n  ~~~~   js   title="code"  \nfn main() {}\n~~~~\n\n后文'
  await sample(page, '')
  await page.keyboard.insertText(pasted)
  await expect(page.locator(popup)).toHaveCount(0)
  const trigger = page.locator(lang)
  await trigger.click()
  await page.keyboard.type('rs')
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe(pasted.replace('js', 'rust'))
  await expect(page.locator('.qy-code .qy-token-keyword')).toContainText('fn')
  await trigger.click()
  await option(page, '纯文本').click()
  expect(await source(page)).toBe(pasted.replace('js', 'text'))
  await trigger.click()
  await page.getByRole('button', { name: '编辑代码块标记' }).click()
  expect(await page.evaluate(() => window.blockEditor.selection.text)).toBe('text')
})

test('Mermaid is a diagram after selection, and switching it back never changes its body', async ({
  page,
}) => {
  const chart = 'flowchart LR\n  A[春] --> B[夏]'
  const text = '题目\n\n~~~txt\n' + chart + '\n~~~\n\n结束'
  await sample(page, text)
  await page.locator(lang).click()
  await page.getByRole('combobox').fill('mmd')
  await option(page, 'Mermaid').click()
  await expect(page.locator('.qy-diagram img')).toBeVisible({ timeout: 12000 })
  expect(await source(page)).toBe(text.replace('txt', 'mermaid'))
  await page.getByRole('button', { name: '编辑图表代码' }).click()
  await expect(page.getByRole('button', { name: '预览图表' })).toBeVisible()
  await page.locator(lang).click()
  await option(page, 'JavaScript').click()
  expect(await source(page)).toBe(text.replace('txt', 'javascript'))
  await expect(page.locator('.qy-diagram')).toHaveCount(0)
})

test('cancel, custom language, read-only mode and changing documents leave no stale controls', async ({
  page,
}) => {
  await sample(page, doc)
  const button = page.locator(lang)
  await button.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('combobox').fill('py')
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  expect(await source(page)).toBe(doc)
  await button.click()
  await page.getByRole('combobox').fill('my-schema')
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe(doc.replace(ticks, ticks + 'my-schema'))
  await expect(button).toHaveText('my-schema')
  await button.click()
  await page.getByRole('combobox').fill('<svg>')
  await expect(page.getByRole('option')).toHaveCount(0)
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe(doc.replace(ticks, ticks + 'my-schema'))
  await sample(page, doc)
  await expect(page.locator(popup)).toHaveCount(0)
  await page.evaluate(() => window.blockEditor.configure({ readOnly: true }))
  await expect(button).toBeDisabled()
  expect(await source(page)).toBe(doc)
})

test('does not suggest languages inside text, nested code examples or metadata', async ({ page }) => {
  for (const [before, after] of [
    ['示例 ', ''],
    [ticks + '\x60md\n', '\n' + ticks + '\x60'],
    ['    ', ''],
    ['---\ntitle: demo\n', '\n---'],
    ['<!--\n', '\n-->'],
  ]) {
    await sample(page, before + after, before.length)
    await page.keyboard.type(ticks + 'py')
    await expect(page.locator(popup)).toHaveCount(0)
  }
})

test('localized controls change immediately and support guarded IME confirmation', async ({ page }) => {
  await sample(page, doc)
  for (const [locale, name, placeholder] of [
    ['en', 'Plain text', 'Find or enter a language'],
    ['ja', 'プレーンテキスト', '言語を検索または入力'],
    ['zh-CN', '纯文本', '搜索或输入语言'],
  ] as const) {
    await page.evaluate((locale) => {
      window.chooseLocale(locale)
      window.blockEditor.configure({})
    }, locale)
    const button = page.locator(lang)
    await expect(button).toHaveText(name)
    await button.click()
    const field = page.getByRole('combobox', { name: placeholder })
    await field.fill('js')
    await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229 })
    await expect(field).toBeVisible()
    await field.press('Escape')
    expect(await source(page)).toBe(doc)
  }
})

test('choosing a language on a new empty block keeps input inside it until the last Backspace', async ({
  page,
}) => {
  await sample(page, '原文', 2)
  await page.evaluate(() => window.blockEditor.command('codeBlock'))
  await page.locator(lang).click()
  await page.getByRole('combobox').fill('py')
  await page.keyboard.press('Enter')
  await expect(page.locator('.cm-content')).toBeFocused()
  const skeleton = '原文\n\n' + ticks + 'python\n\n' + ticks + '\n'
  expect(await source(page)).toBe(skeleton)
  await page.keyboard.insertText('abc')
  for (const text of ['ab', 'a', '']) {
    await page.keyboard.press('Backspace')
    expect(await source(page)).toBe(skeleton.replace('python\n', 'python\n' + text))
    await expect(page.locator(lang)).toHaveCount(1)
    await expect(page.locator(popup)).toHaveCount(0)
  }
  await page.keyboard.press('Backspace')
  expect(await source(page)).toBe('原文')
  await expect(page.locator('.qy-code,.qy-code-header,.qy-language-menu')).toHaveCount(0)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(skeleton)
  await page.keyboard.press('Control+Shift+z')
  expect(await source(page)).toBe('原文')
})

test('editing a pasted fence token and erasing it one key at a time protects code and surrounding prose', async ({
  page,
}) => {
  const prefix = '开头\n\n',
    suffix = '\n' + body + '\n' + ticks + '\n\n尾声'
  for (const key of ['Backspace', 'Delete']) {
    await sample(page, prefix + ticks + 'python' + suffix)
    await page.locator(lang).click()
    await page.locator('.qy-language-source').click()
    expect(await page.evaluate(() => window.blockEditor.selection.text)).toBe('python')
    await page.keyboard.press(key === 'Backspace' ? 'ArrowRight' : 'ArrowLeft')
    for (let text = 'python'; text;) {
      await page.keyboard.press(key)
      text = key === 'Backspace' ? text.slice(0, -1) : text.slice(1)
      expect(await source(page)).toBe(prefix + ticks + text + suffix)
      await expect(page.locator(popup + ', .qy-code-header')).toHaveCount(0)
    }
    await page.keyboard.press(key)
    expect(await source(page)).toBe(prefix + body + '\n\n尾声')
    await expect(page.locator('.qy-code,.qy-code-header,.qy-language-menu')).toHaveCount(0)
  }
})

test('an empty Mermaid choice stays editable until the author supplies a diagram', async ({ page }) => {
  await sample(page, '')
  await page.evaluate(() => window.blockEditor.command('codeBlock'))
  await page.locator(lang).click()
  await option(page, 'Mermaid').click()
  await expect(page.locator('.qy-diagram')).toHaveCount(0)
  await expect(page.locator(lang)).toHaveText('Mermaid')
  const code = 'flowchart LR\n  A-->B'
  await page.keyboard.insertText(code)
  await page.keyboard.press('Escape')
  await expect(page.locator('.qy-diagram img')).toBeVisible({ timeout: 12000 })
  expect(await source(page)).toBe(ticks + 'mermaid\n' + code + '\n' + ticks + '\n')
})

test('changing language picks the right block after an edit above a duplicate header', async ({
  page,
}) => {
  const initial = '题记\n\n~~~js\nconst count = 1;\n~~~\n\n~~~js\nlet a = 7;\n~~~\n\n末尾'
  await sample(page, initial)
  await page.keyboard.insertText('短文\n\n')
  await page.locator(lang).nth(1).click()
  await page.getByRole('combobox').fill('rust')
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe('短文\n\n' + initial.replace('~~~js\nlet', '~~~rust\nlet'))
  await expect(page.locator(lang)).toHaveText(['JavaScript', 'Rust'])
  await page.locator(lang).nth(1).click()
  await page.keyboard.type('html')
  await page.mouse.click(12, 12)
  await expect(page.locator(popup)).toHaveCount(0)
  await expect(page.locator(lang)).toHaveText(['JavaScript', 'Rust'])
})

test('Alt+ArrowDown opens the chooser from the code body in both modes without moving the caret', async ({
  page,
}) => {
  for (const raw of [false, true]) {
    await page.evaluate((source) => window.blockEditor.configure({ source }), raw)
    await sample(page, doc, doc.indexOf('return') + 2)
    await page.keyboard.press('Alt+ArrowDown')
    const field = page.getByRole('combobox')
    await expect(field).toBeFocused()
    await field.fill('py')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(field).toHaveCount(0)
    expect(await source(page)).toBe(doc.replace(ticks, ticks + 'python'))
    expect(await page.evaluate(() => window.blockEditor.selection.from)).toBe(
      doc.indexOf('return') + 2 + 'python'.length,
    )
    await page.keyboard.press('Alt+ArrowDown')
    await expect(field).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('.cm-content')).toBeFocused()
  }
  await sample(page, '普通段落')
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.locator(popup)).toHaveCount(0)
})

test.describe('touch language selection', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 510 } })
  test('tap targets stay inside a small viewport and choose the requested language', async ({
    page,
  }) => {
    await sample(page, doc)
    await page.locator(lang).tap()
    const menu = page.locator(popup)
    await expect(menu).toBeVisible()
    const bounds = await menu.boundingBox()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(360)
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(510)
    await option(page, 'Python').tap()
    await expect(menu).toHaveCount(0)
    expect(await source(page)).toBe(doc.replace(ticks, ticks + 'python'))
  })
})

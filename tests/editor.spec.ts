import { test, expect, type Page } from '@playwright/test'
import { ensureFirstPaint } from './paint'
import type { MarkdownEditor } from '../src/editor'
import { compositionDriver } from './editor.ime'
import { profileEditor } from './editor.profile'

declare global {
  interface Window {
    testEditor: MarkdownEditor
    editorEvents: string[]
  }
}

const html = `<!doctype html>
<html lang="zh-CN"><meta charset="UTF-8">
<link rel="icon" href="data:,">
<script type="module" src="/@vite/client"></script>
<style>
html, body, #editor { height:100%; margin:0 }
:root {
  --paper-width:720px; --font-size:17px; --line-height:1.85;
  --font-body:system-ui; --font-heading:system-ui; --font-mono:monospace;
  --text:#252525; --accent:#d65c3b; --border:#ddd; --muted:#888;
  --faint:#aaa; --bg:#fff; --hover:#eee; --accent-soft:#fef0e0; --selection:#f7ddd5;
}
</style>
<body><div id="editor"></div></body>
</html>`

async function start(page: Page, text: string) {
  // Isolate this editor harness from Vite hot reloads of unrelated app files.
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, () => {})
  // Use the real loopback origin for Vite's module and CSS imports.
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(html)
  await page.evaluate(async (sample) => {
    const modulePath = '/src/editor/index.ts'
    const mod: typeof import('../src/editor') = await import(modulePath)
    window.editorEvents = []
    window.testEditor = new mod.MarkdownEditor(document.querySelector('#editor')!, {
      text: sample,
      resolveImage: (src) => {
        window.editorEvents.push('resolve ' + src)
        if (src !== '插图/湖 上.png') return ''
        const image = document.createElement('canvas')
        image.width = 360
        image.height = 120
        const ctx = image.getContext('2d')!
        ctx.fillStyle = 'blue'
        ctx.fillRect(0, 0, image.width, image.height)
        return image.toDataURL('image/png')
      },
      onImageFile: (file) => window.editorEvents.push('paste ' + file.name),
      onLink: (href) => window.editorEvents.push('link ' + href),
    })
  }, text)
}

const source = (page: Page) => page.evaluate(() => window.testEditor.text)
async function watchDeltas(page: Page) {
  await page.evaluate(() => {
    const editor = window.testEditor
    let previous = editor.view.state.doc
    window.editorEvents = []
    editor.configure({
      onChange(text, changes) {
        if (!changes || changes.length !== previous.length)
          throw new Error('Missing or stale change set')
        previous = changes.apply(previous)
        if (previous.toString() !== text || !previous.eq(editor.view.state.doc))
          throw new Error('Diverging Markdown delta')
        window.editorEvents.push(text)
      },
    })
  })
}
async function preedit(page: Page) {
  return {
    ...(await compositionDriver(page)),
    events: () => page.evaluate(() => window.editorEvents),
    composing: () => page.evaluate(() => window.testEditor.composing),
  }
}
const setText = (page: Page, text: string, pos = text.length) =>
  page.evaluate(
    ([doc, cursor]) => {
      window.testEditor.setText(doc, cursor)
      window.testEditor.focus()
    },
    [text, pos] as const,
  )

test('autofocus starts below properties, while clicks and explicit jumps edit them', async ({
  page,
}) => {
  const front = '---\ntitle: 日记\ndate: 2026-12-28\n---\n'
  const doc = front + '\n# 正文'
  await start(page, doc)
  await watchDeltas(page)
  await page.evaluate(() => window.testEditor.focus())
  const properties = page.locator('.qy-metadata')
  await expect(properties).toBeVisible()
  await expect(page.locator('.cm-content')).not.toContainText('title:')
  expect(await page.evaluate(() => window.testEditor.selection.from)).toBe(front.length)
  expect(await page.evaluate(() => window.editorEvents)).toEqual([])
  const ime = await preedit(page)
  await ime.candidate('zao')
  await ime.commit('早')
  expect(await source(page)).toBe(front + '早\n# 正文')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
  await properties.click()
  await expect(page.locator('.cm-content')).toContainText('title: 日记')
  await page.keyboard.press('Control+End')
  await expect(properties).toBeVisible()
  await page.evaluate(() => window.testEditor.goTo(0))
  await expect(properties).toHaveCount(0)
  await setText(page, doc, 0)
  await expect(properties).toBeVisible()
  await page.evaluate(() => window.testEditor.configure({ source: true }))
  await expect(properties).toHaveCount(0)
  await page.evaluate(() => window.testEditor.configure({ source: false }))
  await expect(properties).toBeVisible()
  expect(await source(page)).toBe(doc)
  const table = front + '| a | b |\n| --- | --- |\n| 1 | 2 |\n'
  await setText(page, table, 0)
  await expect(properties).toBeVisible()
  await expect(page.locator('.qy-table')).toBeVisible()
  await page.keyboard.insertText('尾注')
  expect(await source(page)).toBe(table + '尾注')
  await setText(page, front + '正文', 0)
  await page.keyboard.press('Backspace')
  await expect(properties).toHaveCount(0)
  expect(await source(page)).toBe(front + '正文')
})

test('properties without a final newline support typing, composition and undo without dirtying on open', async ({
  page,
}) => {
  await start(page, '')
  const ime = await preedit(page)
  for (const close of ['---', '...']) {
    const doc = '---\ntitle: 日记\n' + close
    await setText(page, doc, 0)
    const properties = page.locator('.qy-metadata')
    await expect(properties).toBeVisible()
    expect(await source(page)).toBe(doc)
    await ime.candidate('qu')
    await ime.candidate('')
    expect(await source(page)).toBe(doc)
    await page.keyboard.type('Notes')
    expect(await source(page)).toBe(doc + '\nNotes')
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(doc)
    await expect(properties).toBeVisible()
    await ime.candidate('zi')
    await ime.commit('字')
    expect(await source(page)).toBe(doc + '\n字')
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(doc)
    await expect(properties).toBeVisible()
  }
})

test('multiline text insertion preserves blank lines at the viewport edge and document end', async ({
  page,
}) => {
  await start(page, '')
  const insert = '\n\n第 2 次问候：你好！'
  for (const [size, heading, end, raw] of [
    [14000, '##', '', false],
    [14000, '##', '续写', true],
    [100, 'xx', '', false],
    [8, '##', '', true],
  ] as const) {
    const section =
      heading +
      ' 云与光\n\n在水上的清晨，**松树**下有一条小路。 A quiet morning on the lake, reflected in the pine trees. 🌿\n\n'
    const doc = '# 纸上笔记\n\nLinux smoke test\n' + section.repeat(size) + end
    await page.evaluate((source) => window.testEditor.configure({ source }), raw)
    await setText(page, doc, 0)
    await watchDeltas(page)
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText(insert)
    expect(await source(page)).toBe(doc + insert)
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(doc)
    await page.keyboard.press('Control+Shift+z')
    expect(await source(page)).toBe(doc + insert)
  }
})

test('multiline text replacement is a single undo step and normalizes CRLF', async ({ page }) => {
  const doc = '首行\n\n甲 **乙** 丙\n\n末尾'
  await start(page, doc)
  const from = doc.indexOf('甲')
  const to = doc.indexOf('丙') + 1
  await page.evaluate(([a, b]) => window.testEditor.goTo(a, b), [from, to])
  await page.keyboard.insertText('一\r\n\r\n二')
  expect(await source(page)).toBe(doc.slice(0, from) + '一\n\n二' + doc.slice(to))
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
})

let errors: string[]
test.beforeEach(({ page }) => {
  errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && /CodeMirror|RangeError|TypeError/.test(message.text()))
      errors.push(message.text())
  })
})
test.afterEach(() => expect(errors).toEqual([]))

if (process.env.FOLBY_EDITOR_PROFILE === '1') {
  test('Chinese manuscript CPU and heap profile', async ({ page }, info) => {
    await start(page, '')
    await profileEditor(page, info)
  })
}

test('live typography, task history and lossless source switching', async ({ page }) => {
  const doc = [
    '# 中文标题',
    '',
    '这里有 **加粗**、==标记==、$E=mc^2$ 与 [链接](https://example.com)。',
    '',
    '- [ ] 待办事项',
    '',
    '```rust',
    'fn main() {}',
    '```',
    '',
    '$$',
    'x^2',
    '$$',
    '',
    '<img src=x onerror="window.untrustedHTML=true">',
  ].join('\n')
  await start(page, doc)
  await ensureFirstPaint(page)
  const heading = page.locator('.qy-h1')
  await expect(heading).toHaveText('中文标题')
  await expect(page.locator('.qy-strong')).toHaveText('加粗')
  await expect(page.locator('.qy-highlight')).toHaveText('标记')
  await expect(page.locator('.katex')).toHaveCount(2)
  await expect(page.locator('.qy-code .qy-token-keyword')).toContainText('fn')
  await expect(page.locator('.cm-content img[onerror], .cm-content img[src="x"]')).toHaveCount(0)
  await page.locator('.qy-link').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.editorEvents)).toContain('link https://example.com')
  await page.getByRole('checkbox').click()
  await expect(page.getByRole('checkbox')).toBeChecked()
  expect(await source(page)).toBe(doc.replace('[ ]', '[x]'))
  await page.evaluate(() => window.testEditor.command('undo'))
  expect(await source(page)).toBe(doc)
  await page.evaluate(() => window.testEditor.configure({ source: true }))
  await expect(page.locator('.cm-content')).toContainText('# 中文标题')
  await expect(page.locator('.cm-gutters')).toBeVisible()
  await page.evaluate(() => window.testEditor.configure({ source: false }))
  await expect(heading).toHaveText('中文标题')
  expect(await source(page)).toBe(doc)
})

test('heading navigation, nested lists, empty task and code fence continuation', async ({ page }) => {
  await start(page, '')
  await setText(page, '# 标题')
  await page.keyboard.press('Home')
  await page.keyboard.insertText('新')
  expect(await source(page)).toBe('# 新标题')
  await page.keyboard.press('Home')
  await page.keyboard.press('Backspace')
  expect(await source(page)).toBe('新标题')
  await setText(page, '- [x] 起床')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('散步')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe('- [x] 起床\n  - [ ] 散步\n  - [ ] ')
  await setText(page, '- [ ] 睡觉\n- [ ] ')
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe('- [ ] 睡觉\n')
  await page.keyboard.type('```js')
  await page.keyboard.press('Enter')
  await page.keyboard.type('const x = 1')
  expect(await source(page)).toBe('- [ ] 睡觉\n```js\nconst x = 1\n```\n')
})

test('combined styles only wrap committed IME text, cancel safely and undo in one step', async ({
  page,
}) => {
  await start(page, '')
  await setText(page, '')
  await watchDeltas(page)
  const ime = await preedit(page)
  await page.keyboard.press('Control+b')
  await page.keyboard.press('Control+i')
  await ime.candidate('ni')
  await ime.candidate('')
  expect(await source(page)).toBe('')
  expect(await ime.events()).toEqual([])
  await ime.candidate('ni')
  await ime.commit('你好')
  expect(await source(page)).toBe('***你好***')
  expect(await ime.events()).toEqual(['***你好***'])
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe('')
  await page.keyboard.press('Control+y')
  expect(await source(page)).toBe('***你好***')
})

test('IME composition remains intact inside a formatting pair', async ({ page }) => {
  await start(page, '')
  await setText(page, '稿件')
  await page.keyboard.press('Control+b')
  const ime = await preedit(page)
  for (const text of ['h', 'ha', 'hao', '好']) await ime.candidate(text)
  await ime.commit('好')
  await page.keyboard.press('Control+b')
  await page.keyboard.insertText('了')
  expect(await source(page)).toBe('稿件**好**了')
  await expect(page.locator('.qy-strong')).toHaveText('好')
})

test('cell editing preserves padding, supports passing through cells and structural changes', async ({
  page,
}) => {
  const doc = '| 甲 | 乙 |\n|:---|---:|\n| 一 | 二 |'
  await start(page, doc)
  await page.getByRole('cell', { name: '一', exact: true }).click()
  await page.keyboard.type('abc|def')
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('中文')
  expect(await source(page)).toBe('| 甲 | 乙 |\n|:---|---:|\n| abc\\|def | 中文 |')
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('第三行')
  await expect(page.locator('.qy-table tr')).toHaveCount(3)
  await page.getByRole('button', { name: '在右侧插入列' }).click()
  await expect(page.locator('.qy-table th')).toHaveCount(3)
  await page.keyboard.insertText('中间')
  await page.getByRole('button', { name: '居中', exact: true }).click()
  expect(await source(page)).toContain('| :--- | :---: | ---: |')
  await page.keyboard.press('Escape')
  expect(await source(page)).toContain('第三行 | 中间')
  await expect(page.locator('.cm-content')).toBeFocused()
})

test('IME publishes committed text before the matching caret and keeps candidates local', async ({
  page,
}) => {
  await start(page, '')
  await setText(page, '甲')
  await page.evaluate(() => {
    const ed = window.testEditor
    ed.configure({
      onChange: (text) => window.editorEvents.push('text ' + text),
      onSelection: (s) => window.editorEvents.push('caret ' + s.from + ' ' + ed.text),
    })
    window.editorEvents = []
  })
  const ime = await preedit(page)
  await ime.candidate('pin')
  await ime.candidate('pinyin')
  expect(await source(page)).toBe('甲pinyin')
  expect(await ime.events()).toEqual([])
  await ime.commit('拼音')
  await expect.poll(() => ime.events()).toEqual(['text 甲拼音', 'caret 3 甲拼音'])
})

test('IME replaces across Markdown spans without retaining the first pinyin letter', async ({
  page,
}) => {
  await start(page, '')
  const ime = await preedit(page)
  const original = '起 **词语**，终\n\n## 另一个段落'
  for (const sourceMode of [false, true]) {
    await page.evaluate((source) => window.testEditor.configure({ source }), sourceMode)
    for (const [from, to] of [
      [2, 5],
      [5, 9],
      [0, 5],
      [5, 17],
      [4, 6],
      [3, 3],
    ]) {
      await setText(page, original, from)
      await page.evaluate(([a, b]) => window.testEditor.goTo(a, b), [from, to])
      await watchDeltas(page)
      await ime.candidate('n')
      await ime.candidate('ni')
      await ime.processKey('Backspace', true)
      await ime.candidate('n')
      await ime.processKey('Backspace', false)
      await ime.candidate('ni hao')
      await page.keyboard.press('Control+b')
      expect(await ime.composing()).toBe(true)
      expect(await ime.events()).toEqual([])
      await ime.processKey('Space', true)
      await ime.commit('你好，世界！')
      await ime.processKey('Space', false)
      const expected = original.slice(0, from) + '你好，世界！' + original.slice(to)
      expect(await source(page)).toBe(expected)
      expect(await ime.events()).toEqual([expected])
      await page.keyboard.press('Control+z')
      expect(await source(page)).toBe(original)
      await page.keyboard.press('Control+y')
      expect(await source(page)).toBe(expected)
    }
  }
})

test('cancelled preedit preserves selection and prior undo without masking a subsequent real delete', async ({
  page,
}) => {
  await start(page, '手稿')
  const ime = await preedit(page)
  await setText(page, '手稿')
  await page.keyboard.insertText(' **文字**')
  await page.evaluate(() => window.testEditor.goTo(3, 7))
  await watchDeltas(page)
  await ime.candidate('wen')
  await ime.processKey('Escape', true)
  await ime.candidate('')
  await ime.processKey('Escape', false)
  expect(await ime.events()).toEqual([])
  expect(await source(page)).toBe('手稿 **文字**')
  expect(await page.evaluate(() => window.testEditor.selection.text)).toBe('**文字')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe('手稿')
  await page.keyboard.press('Control+y')
  await page.evaluate(() => window.testEditor.goTo(3, 7))
  await page.keyboard.press('Backspace')
  expect(await source(page)).toBe('手稿 **')
  await ime.candidate('ni')
  await ime.processKey('Enter', true)
  await ime.commit('ni')
  await ime.processKey('Enter', false)
  expect(await source(page)).toBe('手稿 ni**')
  expect(await ime.events()).toEqual(['手稿', '手稿 **文字**', '手稿 **', '手稿 ni**'])
})

test('composition cannot land below a table or formula when jumping to a replaced boundary', async ({
  page,
}) => {
  await start(page, '')
  const ime = await preedit(page)
  for (const block of ['| 表头 | 备注 |\n| --- | --- |\n| 甲 | 乙 |', '$$ x^2 $$']) {
    const doc = '起点\n\n' + block + '\n\n终点'
    for (const pos of [4, 4 + block.length]) {
      await setText(page, doc, pos)
      await page.evaluate((n) => window.testEditor.goTo(n), pos)
      await watchDeltas(page)
      await ime.candidate('x')
      await ime.candidate('xin')
      await ime.commit('新')
      expect(await source(page)).toBe(doc.slice(0, pos) + '新' + doc.slice(pos))
      await page.keyboard.press('Control+z')
      expect(await source(page)).toBe(doc)
    }
  }
})

test('WebKit pre-deletion stays inside the composition and its undo history', async ({
  page,
  browserName,
}) => {
  const original = '起 **词语**，终'
  const ime = await preedit(page)
  await start(page, original)
  for (const cancel of [true, false]) {
    await setText(page, original)
    await page.evaluate(() => window.testEditor.goTo(0, 5))
    await watchDeltas(page)
    await page.evaluate((webkit) => {
      // Reproduce the deleteByComposition sequence recorded on WebKitGTK
      // with IBus libpinyin. Chromium's own preedit begins after this step.
      const { view } = window.testEditor
      const event = new InputEvent('beforeinput', { isComposing: true, bubbles: true })
      Object.defineProperty(event, 'inputType', { value: 'deleteByComposition' })
      view.contentDOM.dispatchEvent(event)
      if (webkit) {
        const selection = window.getSelection()!
        const range = selection.getRangeAt(0)
        if (range.toString() !== '起 **词')
          throw new Error('Unexpected selection before IME pre-deletion')
        range.deleteContents()
        selection.collapse(range.startContainer, range.startOffset)
        view.contentDOM.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            isComposing: true,
            inputType: 'deleteByComposition',
          }),
        )
      } else {
        view.dispatch({ changes: { from: 0, to: 5 }, selection: { anchor: 0 }, userEvent: 'input.type' })
      }
    }, browserName === 'webkit')
    await ime.candidate('nihao')
    expect(await ime.events()).toEqual([])
    if (cancel) {
      await ime.candidate('')
      expect(await ime.events()).toEqual([])
    } else {
      await ime.commit('你好')
      expect(await ime.events()).toEqual(['你好语**，终'])
      await page.keyboard.press('Control+z')
    }
    expect(await source(page)).toBe(original)
    expect(await page.evaluate(() => window.testEditor.selection.text)).toBe('起 **词')
  }
})

test('IME protects block boundaries, indentation, front matter and the caret on redo', async ({
  page,
}) => {
  await start(page, '')
  const ime = await preedit(page)
  const prefix =
    '$$\nx^2\n$$\n\n  | 文 | 字 |\n  | --- | --- |\n  | 一 | 二 |\n\n\n\n- [x] 清单\n- [ ] 项目\n\n'
  const first = '  | 文 | 字 |\n  | --- | --- |\n  | 一 | 二 |'
  const linked = first + '\n\n[链接](https://'
  const fence =
    '   $$\n   x^2\n   $$\n' +
    first +
    '\n  ~~~mmd\npie\n   "西" : 2\n  ~~~\n   $$\n   x^2\n   $$\n> 前一行\n> 下一行'
  for (const [doc, a, b] of [
    [first, 0, 0],
    [first + '\n\n$$x^2$$', 1, 0],
    ['   $$\n   x^2\n   $$\n\n---', 0, 0],
    ['  ~~~mmd\npie\n   "西" : 2\n  ~~~\n正文', 0, 0],
    ['---\ntitle: 示例\n---\n$$x^2$$', 14, 17],
    [prefix + '| 文 | 字 |\n| :--- | ---: |\n| 一 | 二 |', 0, prefix.length],
    [linked + 'folby.invalid)与 ==记号== 。', 0, linked.length],
    // A half-deleted fence can extend the preceding GFM table into this line.
    [fence, fence.indexOf('~~~mmd') + 2, fence.indexOf('前一行') + 1],
  ] as const) {
    await setText(page, doc)
    await page.evaluate(([from, to]) => window.testEditor.goTo(from, to), [a, b])
    await watchDeltas(page)
    for (const candidate of ['x', 'xi', 'x', 'xie zuo']) await ime.candidate(candidate)
    await page.keyboard.press('Control+z')
    expect(await ime.composing()).toBe(true)
    expect(await ime.events()).toEqual([])
    await ime.commit('𠮷野家')
    const head = doc.slice(0, Math.min(a, b)) + '𠮷野家'
    const tail = doc.slice(Math.max(a, b))
    expect(await ime.events()).toEqual([head + tail])
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(doc)
    await page.keyboard.press('Control+Shift+z')
    await page.keyboard.insertText('好')
    expect(await source(page)).toBe(head + '好' + tail)
  }
})

test('a saved caret inside a grapheme never deletes its trailing bytes on IME insertion', async ({
  page,
}) => {
  await start(page, '')
  const ime = await preedit(page)
  for (const char of ['𠮷', '👩‍🎓', '🇨🇳', 'e\u0301']) {
    const doc = '前' + char + '后'
    for (let i = 1; i < char.length; i++) {
      await setText(page, doc, 1 + i)
      await ime.candidate('zi')
      await ime.commit('字')
      expect(await source(page)).toBe('前' + char + '字后')
      await page.keyboard.press('Control+z')
      expect(await source(page)).toBe(doc)
    }
  }
})

test('an initial block has a real caret and preserves every following blank line', async ({ page }) => {
  await start(page, '')
  const ime = await preedit(page)
  for (const block of [
    '| 标题 | 类别 |\n|---|---|\n| 一 | 二 |',
    '$$ x^2 $$',
    '---\ntitle: 测试\n---',
  ]) {
    for (const tail of ['', '\n', '\n\n后面的正文。\n']) {
      const doc = block + tail
      const properties = block.startsWith('---')
      await setText(page, doc, 0)
      await watchDeltas(page)
      await ime.candidate('n')
      await ime.candidate('ni')
      await ime.commit('你')
      const edited = properties ? block + '\n你' + tail.slice(1) : '你' + doc
      expect(await source(page)).toBe(edited)
      expect(await ime.events()).toEqual([edited])
      await page.keyboard.press('Control+z')
      expect(await source(page)).toBe(doc)
      await page.keyboard.press('Control+End')
      await ime.candidate('hao')
      await ime.commit('好')
      expect(await source(page)).toBe(doc + (properties && !tail ? '\n好' : '好'))
    }
  }
})

test('typing spaces in a cell preserves exact column padding and escaped pipes', async ({ page }) => {
  const doc = '| 甲 | 乙 |\n|---|---|\n| 一 | 二 |'
  await start(page, doc)
  await watchDeltas(page)
  await page.getByRole('cell', { name: '一' }).click()
  await page.keyboard.type('A B  C|d')
  await page.keyboard.insertText('，中文。')
  expect(await source(page)).toBe(doc.replace('一', 'A B  C\\|d，中文。'))
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
})

test('cell composition supports cancel, pipe escaping, Tab and a single undo', async ({ page }) => {
  const doc = '| 题目 | 备注 |\n| --- | --- |\n| 手稿 | 原文 |'
  await start(page, doc)
  const ime = await preedit(page)
  await watchDeltas(page)
  await page.getByRole('cell', { name: '手稿' }).click()
  await ime.candidate('cao')
  expect(await ime.composing()).toBe(true)
  expect(await source(page)).toBe(doc)
  await ime.candidate('')
  await expect(page.locator('td textarea')).toHaveValue('手稿')
  expect(await ime.events()).toEqual([])
  await ime.candidate('zhong wen')
  await ime.candidate('中文')
  await ime.commit('中|文')
  const expected = doc.replace('手稿', '中\\|文')
  expect(await ime.events()).toEqual([expected])
  await page.keyboard.press('Tab')
  await expect(page.locator('td textarea')).toHaveValue('原文')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
  expect(await ime.composing()).toBe(false)
})

test('a Process key cancellation in a cell restores selection, and real Backspace still deletes', async ({
  page,
}) => {
  const doc = '前言\n\n| 甲 | 乙 |\n| :--- | ---: |\n|词语 |内容|\n\n尾声'
  await start(page, doc)
  await watchDeltas(page)
  const ime = await preedit(page)
  await page.getByRole('cell', { name: '词语' }).click()
  for (const text of ['x', 'xi', 'x', 'xie zuo']) await ime.candidate(text)
  await page.keyboard.press('Control+z')
  await ime.processKey('Escape', true)
  await ime.candidate('')
  await ime.processKey('Escape', false)
  await expect(page.locator('td textarea')).toHaveValue('词语')
  expect(await ime.events()).toEqual([])
  await page.keyboard.press('Backspace')
  expect(await source(page)).toBe(doc.replace('词语', ''))
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
})

test('switching out of a composing cell preserves source focus, escaped offset and redo', async ({
  page,
}) => {
  const doc = '前言\n\n| 甲 | 乙 |\n| :--- | ---: |\n|词语 |内容|\n\n尾声'
  await start(page, doc)
  await watchDeltas(page)
  const ime = await preedit(page)
  await page.getByRole('cell', { name: '词语' }).click()
  await ime.candidate('zhong')
  await ime.candidate('中|文')
  await page.evaluate(() => window.testEditor.configure({ source: true }))
  await expect(page.locator('.cm-content')).toBeFocused()
  const updated = doc.replace('词语', '中\\|文')
  expect(await ime.events()).toEqual([updated])
  expect(await page.evaluate(() => window.testEditor.selection.from)).toBe(updated.indexOf('文 |') + 1)
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
  await page.keyboard.press('Control+Shift+z')
  expect(await source(page)).toBe(updated)
})

test('explicit composition completion publishes synchronously before a tab snapshot', async ({
  page,
}) => {
  await start(page, '')
  await setText(page, '旧稿')
  await watchDeltas(page)
  const ime = await preedit(page)
  await ime.candidate('中文')
  const result = await page.evaluate(() => {
    const ed = window.testEditor
    ed.finishComposition()
    const events = [...window.editorEvents]
    const snapshot = ed.snapshot()
    ed.setText('新稿')
    ed.restore(snapshot)
    return { events, doc: ed.text }
  })
  expect(result).toEqual({ events: ['旧稿中文'], doc: '旧稿中文' })
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe('旧稿')
  expect(await ime.events()).toEqual(['旧稿中文', '旧稿'])
})

test('find, regular expression validation and replace all can be undone', async ({ page }) => {
  await start(page, '')
  await setText(page, '甲乙甲乙甲', 0)
  await page.keyboard.press('Control+h')
  await page.getByPlaceholder('查找').fill('甲')
  await expect(page.locator('.qy-find output')).toContainText('3')
  await page.getByPlaceholder('替换为').fill('山')
  await page.getByRole('button', { name: '全部替换' }).click()
  expect(await source(page)).toBe('山乙山乙山')
  await page.getByRole('button', { name: '正则表达式' }).click()
  await page.getByPlaceholder('查找').fill('[')
  await expect(page.locator('.qy-find output')).toHaveText('表达式无效')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe('甲乙甲乙甲')
})

test('formatting a selected table cell cannot mutate a previous paragraph', async ({ page }) => {
  await start(page, '前文保持原样\n\n| 甲 | 乙 |\n|---|---|\n| 一 | 二 |')
  await page.evaluate(() => window.testEditor.goTo(0, 2))
  await page.getByRole('cell', { name: '一', exact: true }).click()
  await page.keyboard.press('Control+b')
  await page.keyboard.press('Tab')
  await page.evaluate(() => window.testEditor.command('italic'))
  await page.keyboard.press('Escape')
  expect(await source(page)).toBe('前文保持原样\n\n| 甲 | 乙 |\n|---|---|\n| **一** | *二* |')
  await expect(page.locator('td strong')).toHaveText('一')
  await expect(page.locator('td em')).toHaveText('二')
})

test('tab snapshots retain independent selection and undo history', async ({ page }) => {
  await start(page, '第一篇')
  const result = await page.evaluate(() => {
    const ed = window.testEditor
    ed.goTo(3)
    ed.insert('文稿')
    const a = ed.snapshot()
    ed.setText('第二篇')
    ed.goTo(3)
    ed.insert('日记')
    const b = ed.snapshot()
    ed.restore(a)
    const cursor = ed.selection.from
    const text = ed.text
    ed.command('undo')
    const first = ed.text
    ed.restore(b)
    ed.command('undo')
    return { cursor, text, first, second: ed.text }
  })
  expect(result).toEqual({ cursor: 5, text: '第一篇文稿', first: '第一篇', second: '第二篇' })
})

test('cold edited tabs drop syntax data, keep history and rebuild with current settings', async ({
  page,
}) => {
  await start(page, '')
  const result = await page.evaluate(async () => {
    const ed = window.testEditor
    const { releasePreviews } = await import('/src/reading.ts' as string)
    const { structure } = await import('/src/editor/manuscript.ts' as string)
    const tabs = Array.from({ length: 9 }, (_, index) => {
      const text = '# 文稿 ' + index + '\n\n首行\n\n'
      ed.setText(text, text.length)
      ed.insert('**保留**')
      ed.command('undo')
      return { text, used: index, snap: ed.snapshot(), revision: 2 }
    })
    ed.setText('当前标签')
    const attached = () =>
      tabs.filter((t) => t.snap.state.field(structure, false) !== undefined).map((t) => t.used)
    releasePreviews(tabs)
    const warm = attached()
    releasePreviews(tabs, 0)
    const cold = attached()
    const compact = tabs[0].snap.state
    releasePreviews(tabs, 0)
    const same = compact === tabs[0].snap.state
    ed.configure({ source: true })
    const values = tabs.map((t) => {
      ed.restore(t.snap)
      const cursor = ed.selection.from === t.text.length
      const hasSyntax = ed.view.state.field(structure, false) !== undefined
      const source = ed.view.dom.classList.contains('qy-source')
      ed.command('redo')
      const after = ed.text === t.text + '**保留**'
      ed.command('undo')
      return (
        cursor &&
        hasSyntax &&
        source &&
        after &&
        ed.text === t.text &&
        ed.text === ed.view.state.doc.toString()
      )
    })
    return { warm, cold, same, values }
  })
  expect(result).toEqual({ warm: [4, 5, 6, 7, 8], cold: [], same: true, values: Array(9).fill(true) })
})

test('a compacted tab restores table rendering and a live search with both input values', async ({
  page,
}) => {
  const text = '# 标题\n\n| 名称 | 说明 |\n| --- | --- |\n| 正文 | **内容** |\n\n结束'
  await start(page, text)
  await page.evaluate(() => window.testEditor.command('replace'))
  const find = page.locator('.qy-find [name=search]')
  const replace = page.locator('.qy-find [name=replace]')
  await find.fill('正文')
  await replace.fill('替换')
  await page.evaluate(async () => {
    const { releasePreviews } = await import('/src/reading.ts' as string)
    const ed = window.testEditor
    const snap = ed.snapshot()
    ed.setText('别的文稿')
    releasePreviews([{ revision: 1, snap }], 0)
    ed.restore(snap)
  })
  await expect(page.locator('.qy-table strong')).toHaveText('内容')
  await expect(find).toHaveValue('正文')
  await expect(replace).toHaveValue('替换')
  expect(await source(page)).toEqual(text)
})

test('relative images, blocked external images, paste and editing text before an image', async ({
  page,
}) => {
  await start(page, '正文\n\n![山与水](<插图/湖 上.png>)\n\n![远程](https://example.com/a.png)')
  const image = page.getByRole('img', { name: '山与水' })
  await expect(image).toBeVisible()
  await expect(page.locator('.qy-image-error')).toHaveText('远程')
  await page.evaluate(() => {
    window.testEditor.insert('甲')
    const transfer = new DataTransfer()
    transfer.items.add(new File(['test'], '示例.png', { type: 'image/png' }))
    window.testEditor.view.contentDOM.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true }),
    )
  })
  await expect(image).toBeVisible()
  const events = await page.evaluate(() => window.editorEvents)
  expect(events.filter((s) => s === 'resolve 插图/湖 上.png')).toHaveLength(1)
  expect(events).toContain('paste 示例.png')
  await image.click()
  await expect(page.locator('.cm-content')).toContainText('![山与水](<插图/湖 上.png>)')
})

test('focus, typewriter and late document editing remain responsive', async ({ page }) => {
  const chapter = '## 小节标题\n\n这一段记录我在山里听见的声音，**山雀**、风和叶子。\n\n'
  await start(page, chapter.repeat(3000))
  const elapsed = await page.evaluate(() => {
    const ed = window.testEditor
    ed.configure({ focusMode: true, typewriter: true })
    ed.goTo(ed.text.length)
    const start = performance.now()
    for (let i = 0; i < 10; i++) ed.insert('甲')
    return performance.now() - start
  })
  expect(elapsed).toBeLessThan(3000)
  await expect(page.locator('.qy-dim').first()).toBeAttached()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const view = window.testEditor.view
        const box = view.scrollDOM.getBoundingClientRect()
        const cursor = view.coordsAtPos(view.state.selection.main.head)
        if (!cursor) return 10000
        return Math.abs((box.top + box.bottom - cursor.top - cursor.bottom) / 2)
      }),
    )
    .toBeLessThan(36)
  expect((await source(page)).endsWith('甲'.repeat(10))).toBe(true)
})

test('image refresh uses a fresh lifetime and current offsets without rewriting shared references', async ({
  page,
}) => {
  const doc = '说明\n\n![甲](<插图/湖 上.png>)\n\n![乙][ref]\n\n[ref]: second.png'
  await start(page, doc)
  const images = page.locator('.qy-image')
  await expect(images).toHaveCount(2)
  await page.evaluate(() => {
    const ed = window.testEditor
    window.editorEvents = []
    ed.configure({
      resolveImage: (src, signal) => {
        window.editorEvents.push('load ' + src)
        signal.addEventListener('abort', () => window.editorEvents.push('abort ' + src))
        return ''
      },
    })
    ed.insert('开篇。')
  })
  const ranges = await page.evaluate(() => {
    const ed = window.testEditor
    const [first, second] = [...ed.view.dom.querySelectorAll('.qy-image')]
    const position = ed.imageRange(first)!
    ed.refreshImage(position.source)
    return {
      text: ed.text.slice(position.from, position.to),
      url: ed.text.slice(position.urlFrom, position.urlTo),
      source: position.source,
      shared: !!ed.imageRange(second),
    }
  })
  expect(ranges).toEqual({
    text: '![甲](<插图/湖 上.png>)',
    url: '<插图/湖 上.png>',
    source: '插图/湖 上.png',
    shared: false,
  })
  const events = await page.evaluate(() => window.editorEvents)
  expect(events.filter((e) => e === 'load 插图/湖 上.png')).toHaveLength(2)
  expect(events.filter((e) => e === 'abort 插图/湖 上.png')).toHaveLength(1)
  expect(events.filter((e) => e === 'load second.png')).toHaveLength(1)
  expect(await source(page)).toBe('开篇。' + doc)
})

test('focus mode keeps context legible and honors forced colors and increased contrast', async ({
  page,
}) => {
  await start(page, '当前段落\n\n四周的文字\n\n| 甲 | 乙 |\n|---|---|\n| 一 | 二 |')
  await page.evaluate(() => window.testEditor.configure({ focusMode: true }))
  const context = page.locator('.cm-line').filter({ hasText: '四周的文字' })
  const table = page.locator('.qy-table')
  await expect(context).toHaveCSS('opacity', '0.52')
  await expect(table).toHaveCSS('opacity', '0.52')
  await context.hover()
  await expect(context).toHaveCSS('opacity', '0.9')
  await table.hover()
  await expect(table).toHaveCSS('opacity', '0.9')
  await page.mouse.move(0, 0)
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await expect(context).toHaveCSS('opacity', '0.55')
  await page.emulateMedia({ forcedColors: 'active' })
  await expect(context).toHaveCSS('opacity', '1')
  await expect(table).toHaveCSS('opacity', '1')
  await page.emulateMedia({ forcedColors: 'none', contrast: 'more' })
  await expect(context).toHaveCSS('opacity', '1')
  await expect(table).toHaveCSS('opacity', '1')
})

test('the macOS find panel exposes its native replacement shortcut', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }))
  await start(page, 'Mac 示例')
  await page.evaluate(() => window.testEditor.command('find'))
  await expect(page.locator('.qy-expand')).toHaveAttribute('title', /⌥⌘F/)
})

test('text tracking excludes headings and source, with stable older-WebKit fallbacks', async ({
  page,
}) => {
  await start(page, '# 中文，Latin。\n\n正文，测试。\n\n> 引文\n\n~~~\nconst a = 1\n~~~')
  const computed = await page.evaluate(() => {
    document.documentElement.style.setProperty('--tracking', '0.75px')
    const sheet = [...document.styleSheets].find(
      (s) =>
        s.ownerNode instanceof HTMLStyleElement &&
        s.ownerNode.dataset.viteDevId?.endsWith('/editor.css'),
    )
    if (!sheet) throw new Error('Missing editor stylesheet')
    for (let i = sheet.cssRules.length - 1; i >= 0; i--)
      if (sheet.cssRules[i] instanceof CSSSupportsRule) sheet.deleteRule(i)
    const style = (selector: string) => getComputedStyle(document.querySelector(selector)!)
    return {
      padding: parseFloat(style('.cm-content').paddingLeft),
      quote: style('.qy-quote').borderLeftWidth,
      background: style('.qy-code').backgroundColor,
      heading: style('.qy-h1').letterSpacing,
      body: style('.qy-quote').letterSpacing,
    }
  })
  expect(computed.padding).toBeGreaterThan(20)
  expect(computed.quote).toBe('3px')
  expect(computed.background).not.toBe('rgba(0, 0, 0, 0)')
  expect(computed.heading).not.toBe('0.75px')
  expect(computed.body).toBe('0.75px')
  await page.evaluate(() => window.testEditor.configure({ source: true }))
  await expect(page.locator('.cm-line').first()).not.toHaveCSS('letter-spacing', '0.75px')
})

test('Ctrl+Shift+Z redoes IME-adjacent edits for either reported letter case', async ({ page }) => {
  await start(page, '')
  const ime = await preedit(page)
  for (const combo of ['Control+Shift+z', 'Control+Shift+Z', 'Control+y']) {
    await setText(page, '测试\n\n')
    await watchDeltas(page)
    await ime.candidate('xu xie')
    await ime.commit('续写')
    await page.keyboard.insertText('（1）')
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe('测试\n\n续写')
    await page.keyboard.press(combo)
    expect(await source(page)).toBe('测试\n\n续写（1）')
    // An empty redo branch must also leave the previous change alone.
    await page.keyboard.press(combo)
    expect(await source(page)).toBe('测试\n\n续写（1）')
  }
})

test('table shortcuts honor letter case, Shift+Tab and IME undo boundaries', async ({ page }) => {
  const doc = '| 标题 | 进度 |\n| --- | --- |\n| 手稿 | 待定 |'
  await start(page, doc)
  await watchDeltas(page)
  const ime = await preedit(page)
  await page.getByRole('cell', { name: '待定' }).click()
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('td textarea')).toHaveValue('手稿')
  await ime.candidate('wen')
  await ime.commit('文稿')
  for (const combo of ['Control+Shift+z', 'Control+Shift+Z', 'Control+y']) {
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(doc)
    await page.keyboard.press(combo)
    expect(await source(page)).toBe(doc.replace('手稿', '文稿'))
    await expect(page.locator('td textarea')).toHaveValue('文稿')
  }
})

test('Shift list shortcuts accept Chinese punctuation without triggering unshifted formats', async ({
  page,
}) => {
  await start(page, '')
  for (const [digit, key, prefix] of [
    ['7', '＆', '1. '],
    ['8', '＊', '- '],
    ['9', '（', '- [ ] '],
  ]) {
    await setText(page, '列表')
    await page.keyboard.press('Control+Shift+' + digit)
    expect(await source(page)).toBe(prefix + '列表')
    await page
      .locator('.cm-content')
      .dispatchEvent('keydown', { ctrlKey: true, shiftKey: true, key, code: 'Digit' + digit })
    expect(await source(page)).toBe('列表')
  }
  await page.keyboard.press('Control+Shift+1')
  await page.keyboard.press('Control+Shift+b')
  await page.locator('.cm-content').dispatchEvent('keydown', {
    ctrlKey: true,
    shiftKey: true,
    key: 'Process',
    code: 'KeyZ',
    keyCode: 229,
    isComposing: true,
  })
  expect(await source(page)).toBe('列表')
})

test('reference aliases, link targets and footnote jumps are resolved outside code samples', async ({
  page,
}) => {
  const doc = [
    '来源 [编辑器][cm] 与注释[^1]。',
    '',
    '    [cm]: https://wrong.example',
    '',
    '[cm]: https://codemirror.net',
    '',
    '[^1]: 这里是脚注的正文。',
  ].join('\n')
  await start(page, doc)
  await expect(page.locator('.qy-link')).toHaveText('编辑器')
  await page.locator('.qy-link').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.editorEvents)).toContain('link https://codemirror.net')
  await expect(page.locator('.qy-note')).toHaveText('1')
  await page.locator('.qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.testEditor.selection.line)).toBe(7)
  expect(await source(page)).toBe(doc)
})

test('scroll position follows the document when reading away from the caret', async ({ page }) => {
  const chapter = '## 第二节\n\n简单的正文和 **加粗** 段落。\n\n'
  await start(page, chapter.repeat(80))
  const position = () => page.evaluate(() => window.testEditor.view.scrollDOM.scrollTop)
  await page.evaluate(() => {
    window.testEditor.view.scrollDOM.scrollTop = 2300
  })
  await expect.poll(position).toBeGreaterThan(2100)
  await page.evaluate(() => window.testEditor.configure({ source: true }))
  await expect(page.locator('.qy-source')).toBeVisible()
  await expect.poll(position).toBeGreaterThan(1600)
  await page.evaluate(() => {
    const ed = window.testEditor
    const before = ed.snapshot()
    ed.setText('另一篇')
    ed.restore(before)
    ed.configure({ source: false })
  })
  await expect.poll(position).toBeGreaterThan(1900)
})

test('dense source keeps viewport highlighting, text, live mode and undo', async ({ page }) => {
  await start(page, '')
  const doc = '## 云与光\n\n在水上的清晨，**松树**下有一条小路。\n\n'.repeat(14000)
  await page.evaluate((s) => {
    window.testEditor.setText(s)
    window.testEditor.configure({ source: true })
    window.testEditor.focus()
  }, doc)
  await expect(page.locator('.qy-source .qy-token-heading').first()).toBeVisible()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('末尾')
  expect(await page.evaluate(() => window.testEditor.text.endsWith('末尾'))).toBe(true)
  await page.keyboard.press('Control+z')
  expect(await page.evaluate(() => window.testEditor.text)).toBe(doc)
  await page.evaluate(() => {
    window.testEditor.goTo(0)
    window.testEditor.configure({ source: false })
  })
  await expect(page.locator('.qy-h2').first()).toBeVisible()
})

test('large document input benchmark', async ({ page }) => {
  await start(page, '')
  const result = await page.evaluate(async () => {
    const ed = window.testEditor
    const doc =
      '# Header\n\nThis is a paragraph with **bold** and _italic_.\n\n- [x] Task 1\n- [ ] Task 2\n\n'.repeat(
        10000,
      )
    const started = performance.now()
    ed.setText(doc, 20)
    const setupMs = performance.now() - started
    const samples: number[] = []
    let length = 0
    // Let the browser paint between samples. The measured interval is
    // synchronous editor dispatch and reading Markdown, excluding that paint.
    for (let i = 0; i < 45; i++) {
      await new Promise(requestAnimationFrame)
      const start = performance.now()
      ed.view.dispatch({
        changes: { from: 20 + i, insert: '中' },
        selection: { anchor: 21 + i },
        userEvent: 'input.type',
      })
      length = ed.text.length
      if (i >= 5) samples.push(performance.now() - start)
    }
    samples.sort((a, b) => a - b)
    return {
      initial: doc.length,
      length,
      samples: samples.length,
      setupMs,
      p50: samples[19],
      p95: samples[37],
      max: samples[39],
    }
  })
  expect(result.length).toBe(result.initial + 45)
  console.log('Editor benchmark (milliseconds)', JSON.stringify(result))
})

test('long Chinese manuscript keeps headings, links and precise offsets after distant jumps', async ({
  page,
}) => {
  const section = '## 章节\n\n在这里，**写作**，查看 [资料][id] 或脚注[^1]。\n\n- [ ] 练习\n\n'
  const doc = section.repeat(6000) + '[id]: https://example.com\n\n[^1]: 附注\n'
  await start(page, doc)
  await watchDeltas(page)
  for (const chapter of [5500, 12, 3011, 5999, 0]) {
    const pos = chapter * section.length + 3
    await page.evaluate((n) => window.testEditor.goTo(n), pos)
    await expect
      .poll(() =>
        page.evaluate((n) => {
          const v = window.testEditor.view
          const rect = v.coordsAtPos(n)
          const node = v.domAtPos(n).node
          const el = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')
          return (
            !!rect && rect.top >= 0 && rect.bottom <= innerHeight && !!el?.classList.contains('qy-h2')
          )
        }, pos),
      )
      .toBe(true)
    await expect(page.locator('.qy-link').first()).toHaveAttribute('data-qy-link', 'https://example.com')
    await expect(page.locator('.qy-note').first()).toHaveAttribute('title', /附注/)
    await page.keyboard.insertText('新')
    expect(await page.evaluate((n) => window.testEditor.text.slice(n, n + 3), pos)).toBe('新章节')
    await page.keyboard.press('Control+z')
  }
  expect(await source(page)).toBe(doc)
})

test('short code lines never set the default text height for a manuscript', async ({ page }) => {
  const prose = '行文中有 **重点**。\n\n'.repeat(1600)
  const code = '~~~text\n' + 'ok\n'.repeat(200) + '~~~\n\n'
  await start(page, prose + code + prose)
  await ensureFirstPaint(page)
  const height = () => page.evaluate(() => window.testEditor.view.defaultLineHeight)
  const bodyHeight = await height()
  await page.evaluate((pos) => window.testEditor.goTo(pos), prose.length + 308)
  await expect(page.locator('.qy-code').first()).toBeVisible()
  expect(await height()).toBeCloseTo(bodyHeight, 0)
})

test('long fences and large tables preserve context, selection and undo in their middle', async ({
  page,
}) => {
  const body = 'const line = "**代码不是正文**";\n'.repeat(7000)
  const rows = '| 测试 | **标记** |\n'.repeat(7000)
  const doc = '## 章\n\n~~~js\n' + body + '~~~\n\n| 主题 | 内容 |\n|---|---|\n' + rows + '\n## 末尾\n'
  await start(page, doc)
  await ensureFirstPaint(page)
  await watchDeltas(page)
  const codeOffset = doc.indexOf(body) + Math.floor(body.length / 2)
  const tableOffset = doc.indexOf(rows) + Math.floor(rows.length / 2)
  for (const [pos, expected] of [
    [codeOffset, 'qy-code'],
    [tableOffset, 'qy-raw'],
    [codeOffset, 'qy-code'],
  ] as const) {
    await page.evaluate((n) => window.testEditor.goTo(n), pos)
    await expect
      .poll(() =>
        page.evaluate((n) => {
          const node = window.testEditor.view.domAtPos(n).node
          return (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')?.className
        }, pos),
      )
      .toContain(expected)
    await expect(page.locator('.qy-table td')).toHaveCount(0)
    await expect(page.locator('.qy-strong')).toHaveCount(0)
    if (expected === 'qy-code')
      await expect(page.locator('.qy-token-keyword').first()).toHaveText('const')
    await page.keyboard.insertText('中')
    expect(await page.evaluate((n) => window.testEditor.text[n], pos)).toBe('中')
    await page.keyboard.press('Control+z')
  }
  expect(await source(page)).toBe(doc)
})

test('giant single-line plain prose remains editable by IME without changing neighbouring bytes', async ({
  page,
}) => {
  const doc = '长风破浪会有时。'.repeat(20000)
  const pos = doc.length / 2
  await start(page, doc)
  await page.evaluate((n) => window.testEditor.goTo(n, n + 2), pos)
  await watchDeltas(page)
  const ime = await preedit(page)
  await ime.candidate('xin')
  await ime.commit('新字')
  expect(await source(page)).toBe(doc.slice(0, pos) + '新字' + doc.slice(pos + 2))
  await page.keyboard.press('Control+z')
  expect(await source(page)).toBe(doc)
})

test('a CJK caret remains visible and stable near the end of a very long wrapped line', async ({
  page,
}) => {
  const doc = '东风夜放花千树，更吹落星如雨。'.repeat(12500)
  await start(page, doc)
  const ime = await preedit(page)
  await watchDeltas(page)
  for (const a of [166532, 123123, 8192, 159153]) {
    const b = a + 42
    await page.evaluate(([from, to]) => window.testEditor.goTo(from, to), [a, b])
    await expect
      .poll(() =>
        page.evaluate(() => {
          const { view } = window.testEditor
          const bounds = view.scrollDOM.getBoundingClientRect()
          const caret = view.coordsAtPos(view.state.selection.main.from)
          return !!caret && bounds.top <= caret.top && caret.bottom <= bounds.bottom
        }),
      )
      .toBe(true)
    for (const candidate of ['x', 'xi', 'x', 'xie zuo']) await ime.candidate(candidate)
    await ime.commit('写作')
    expect(await source(page)).toBe(doc.slice(0, a) + '写作' + doc.slice(b))
    expect(await page.evaluate(() => window.testEditor.selection.line)).toBe(1)
    await page.keyboard.press('Control+z')
    expect(await source(page)).toBe(doc)
  }
})

test('visual breaks preserve logical lines, source and clipboard across joins and splits', async ({
  page,
}) => {
  const prefix = '开头\n\n'
  const doc = prefix + '甲乙丙丁，'.repeat(8300) + '\n\n结尾'
  await start(page, doc)
  for (const sourceMode of [false, true]) {
    await page.evaluate((source) => window.testEditor.configure({ source }), sourceMode)
    const at = prefix.length + 8192
    await page.evaluate((pos) => window.testEditor.goTo(pos), at)
    await page.keyboard.press('Enter')
    expect(await source(page)).toBe(doc.slice(0, at) + '\n' + doc.slice(at))
    await page.keyboard.press('Backspace')
    expect(await source(page)).toBe(doc)
    const result = await page.evaluate(() => {
      const editor = window.testEditor
      editor.goTo(0, editor.text.length)
      // Use an in-memory DataTransfer without accessing the host clipboard.
      const data = new DataTransfer()
      editor.view.contentDOM.dispatchEvent(
        new ClipboardEvent('copy', { clipboardData: data, cancelable: true, bubbles: true }),
      )
      return {
        text: data.getData('text/plain').replace(/\r\n/g, '\n'),
        lines: editor.view.state.doc.lines,
      }
    })
    expect(result).toEqual({ text: doc, lines: 5 })
  }
})

test('unfinished markers stay visible, and widgets remain accurate after preceding edits', async ({
  page,
}) => {
  await start(page, '')
  for (const marker of ['#', '##', '*', '1.', '>']) {
    await setText(page, marker)
    await expect(page.locator('.cm-content')).toHaveText(marker)
  }
  await setText(page, '前言\n\n- [ ] 任务', 0)
  await page.keyboard.insertText('一段新文字')
  await page.getByRole('checkbox').click()
  expect(await source(page)).toBe('一段新文字前言\n\n- [x] 任务')
})

test('a mixed edit sequence keeps Markdown callbacks identical to the document', async ({ page }) => {
  await start(page, '开篇\n\n- [ ] 测试\n\n尾声')
  const result = await page.evaluate(() => {
    const ed = window.testEditor
    let seed = 101,
      callbackText = ed.text
    ed.configure({
      onChange: (text) => {
        callbackText = text
      },
    })
    const random = (n: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed % n
    }
    const values = [
      '\\',
      '|',
      '**',
      '---',
      '$$',
      '🦉',
      ' ',
      'a',
      '/',
      '[]',
      '\n',
      '\n### 标题\n',
      '- [ ] ',
      '<u>x</u>',
      '~~删除线~~',
    ]
    const formats = [
      'h1',
      'paragraph',
      'bold',
      'strike',
      'quote',
      'link',
      'hr',
      'table',
      'codeBlock',
      'mathBlock',
      'undo',
      'redo',
    ] as const
    for (let i = 0; i < 150; i++) {
      const length = ed.view.state.doc.length
      const from = random(length + 1)
      const to = from + random(Math.min(10, length - from + 1))
      ed.view.dispatch({ selection: { anchor: from, head: to } })
      const action = random(12)
      if (action < 3) ed.command(formats[random(formats.length)])
      else if (action === 3) ed.configure({ source: !ed.view.dom.classList.contains('qy-source') })
      else if (action === 4)
        ed.view.dispatch({
          changes: [
            { from: 0, insert: 'A' },
            { from: length, insert: 'B' },
          ],
        })
      else ed.insert(values[random(values.length)])
      if (ed.text !== ed.view.state.doc.toString() || ed.text !== callbackText) return i
    }
    return -1
  })
  expect(result).toBe(-1)
})

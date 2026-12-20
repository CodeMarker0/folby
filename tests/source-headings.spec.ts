import { expect, test, type Page } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'
import { compositionDriver } from './editor.ime'

declare global {
  interface Window {
    headingEditor: MarkdownEditor
  }
}

async function start(page: Page, text: string) {
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
      '<link rel="stylesheet" href="/src/app.css"><body><div id="source-editor" style="height:100vh"></div></body></html>',
  )
  await page.evaluate(async (text) => {
    const path = '/src/editor/index.ts'
    const module: typeof import('../src/editor') = await import(path)
    window.headingEditor = new module.MarkdownEditor(document.querySelector('#source-editor')!, {
      source: true,
      text,
    })
    window.headingEditor.focus()
  }, text)
  await expect(page.locator('.qy-source .cm-gutters')).toBeVisible()
}
const go = (page: Page, from: number, to = from) =>
  page.evaluate(([from, to]) => window.headingEditor.goTo(from, to), [from, to])
const markdown = (page: Page) => page.evaluate(() => window.headingEditor.text)

test('six levels have distinct line heights and keep literal source syntax', async ({ page }) => {
  const rows = [
    '# 湖上清晨 · Morning Light ###',
    '## **二级** [链接](notes.md)',
    '### 编辑器',
    '#### 章节',
    '##### 子标题',
    '###### 附记',
    '普通正文',
    '',
    '另一种标题',
    '===',
    '',
    '第一行',
    '第二行',
    '---',
  ]
  await start(page, rows.join('\n'))
  const lines = page.locator('.cm-content .cm-line')
  await expect(lines).toHaveCount(rows.length)
  const styles = await lines.evaluateAll((lines) =>
    lines.map((e) => ({
      text: e.textContent,
      font: parseFloat(getComputedStyle(e).fontSize),
      height: e.getBoundingClientRect().height,
    })),
  )
  expect(styles.map((s) => s.text)).toEqual(rows)
  for (let i = 0; i < 6; i++) {
    expect(styles[i].font).toBeGreaterThan(styles[i + 1].font)
    expect(styles[i].height).toBeGreaterThan(styles[i + 1].height)
  }
  expect(styles[8].font).toBe(styles[0].font)
  expect(styles[11].font).toBe(styles[1].font)
  expect(styles[12].font).toBe(styles[1].font)
  for (const index of [9, 13]) expect(styles[index].height).toBe(styles[6].height)
  await expect(lines.first().locator('.qy-token-mark')).toHaveText(['#', '###'])
  await expect(lines.nth(1).locator('.qy-token-bold').first()).toBeVisible()
})

test('only actual Markdown headings are enlarged', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1450 })
  const text = [
    '---',
    'title: 文稿',
    '# YAML comment',
    '---',
    '',
    '<!--',
    '# hidden',
    'Setext',
    '===',
    '-->',
    '',
    '~~~markdown',
    '# example',
    'Fake',
    '---',
    '~~~',
    '',
    '\x60\x60\x60',
    '## example',
    '\x60\x60\x60',
    '',
    '    # indented code',
    '',
    '$$',
    '### math',
    '$$',
    '',
    '<pre>',
    '## sample',
    '</pre>',
    '',
    '\\# escaped',
    '#hashtag',
    '####### too deep',
    '',
    '---',
    '',
    '  # 有效标题',
    '',
    '> ## 引用标题',
    '',
    '- ### 列表标题',
  ].join('\n')
  await start(page, text)
  await expect(page.locator('.cm-content .qy-heading')).toHaveText([
    '  # 有效标题',
    '> ## 引用标题',
    '- ### 列表标题',
  ])
  expect(await markdown(page)).toBe(text)
})

test('wrapped titles and their following paragraphs align with line numbers at any zoom', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 530, height: 800 })
  await start(
    page,
    '# 标题 ' +
      'Summer on the lake / 風の手紙 '.repeat(3) +
      '\n' +
      '这是正文，行号应保持对齐。'.repeat(4) +
      '\n## 第二节\n尾声',
  )
  // Headless WebKit on Windows can withhold all animation frames until the first paint.
  if (browserName === 'webkit' && process.platform === 'win32')
    await page.screenshot({ clip: { x: 0, y: 0, width: 1, height: 1 } })
  for (const size of [17, 23, 14]) {
    await page.evaluate((size) => {
      document.documentElement.style.setProperty('--font-size', size + 'px')
      window.headingEditor.configure({ source: true })
    }, size)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const center = (e: Element) => {
            const range = document.createRange()
            range.selectNodeContents(e)
            const rect = range.getClientRects()[0]
            return rect.top + rect.height / 2
          }
          const lines = [...document.querySelectorAll('.cm-content .cm-line')]
          const nums = [
            ...document.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement'),
          ].filter((n) => n.style.visibility !== 'hidden')
          if (lines.length !== 4 || nums.length !== lines.length) return false
          if (lines[0].clientHeight < 2 * parseFloat(getComputedStyle(lines[0]).lineHeight)) return false
          return lines.every(
            (line, i) =>
              nums[i].textContent === String(i + 1) &&
              Math.abs(line.getBoundingClientRect().top - nums[i].getBoundingClientRect().top) < 2 &&
              Math.abs(center(line) - center(nums[i])) < 4,
          )
        }),
      )
      .toBe(true)
  }
})

test('editing ATX and Setext markers preserves selection, history and mode switching', async ({
  page,
}) => {
  const text = '# 起点\n\n附录\n---\n正文'
  await start(page, text)
  const first = page.locator('.cm-content .cm-line').first()
  await go(page, 0)
  await page.keyboard.insertText('#')
  await expect(first).toHaveClass(/qy-h2/)
  await go(page, 0, 3)
  await page.keyboard.press('Backspace')
  await expect(first).not.toHaveClass(/qy-heading/)
  await page.keyboard.press('Control+z')
  await expect(first).toHaveClass(/qy-h2/)
  await page.keyboard.press('Control+z')
  expect(await markdown(page)).toBe(text)
  const mark = text.indexOf('---')
  await go(page, mark, mark + 3)
  await page.keyboard.insertText('===')
  await expect(page.locator('.cm-content .qy-h1')).toHaveCount(2)
  await go(page, 2, mark - 1)
  for (const source of [false, true]) {
    const actual = await page.evaluate((source) => {
      const e = window.headingEditor
      e.configure({ source })
      const { from, to } = e.view.state.selection.main
      return [from, to]
    }, source)
    expect(actual).toEqual([2, mark - 1])
  }
  await page.keyboard.press('Control+z')
  expect(await markdown(page)).toBe(text)
  await expect(page.locator('.cm-content .qy-h2')).toHaveText('附录')
})

test('composition in a heading keeps source markers and commits exactly once', async ({ page }) => {
  const text = '## 初稿\n正文'
  await start(page, text)
  await go(page, 3)
  const ime = await compositionDriver(page)
  for (const candidate of ['n', 'ni', '你']) {
    await ime.candidate(candidate)
    await expect(page.locator('.cm-content .qy-h2')).toHaveCount(1)
  }
  await ime.commit('你')
  await expect.poll(() => markdown(page)).toBe('## 你初稿\n正文')
  await page.keyboard.press('Control+z')
  await expect.poll(() => markdown(page)).toBe(text)
})

test('source headings and line numbers follow distant jumps in a large manuscript', async ({ page }) => {
  const section = '## 章节标题\n\n写作、记录与分享。**粗体** [链接](notes.md)\n\n'
  const text = section.repeat(25000)
  await start(page, text)
  for (const chapter of [23987, 12, 14221, 24999, 0]) {
    const pos = chapter * section.length + 3
    await go(page, pos)
    await expect
      .poll(() =>
        page.evaluate((pos) => {
          const view = window.headingEditor.view
          const rect = view.coordsAtPos(pos)
          const node = view.domAtPos(pos).node
          const line = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')
          const num = String(view.state.doc.lineAt(pos).number)
          const marker = [...view.dom.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(
            (e) => e.textContent === num,
          )
          return (
            !!rect &&
            rect.top >= 0 &&
            rect.bottom <= innerHeight &&
            !!line?.classList.contains('qy-h2') &&
            !!marker &&
            Math.abs(marker.getBoundingClientRect().top - line.getBoundingClientRect().top) < 2
          )
        }, pos),
      )
      .toBe(true)
    await page.keyboard.insertText('新')
    expect(await page.evaluate((pos) => window.headingEditor.text.slice(pos, pos + 3), pos)).toBe(
      '新章节',
    )
    await page.keyboard.press('Control+z')
  }
  expect(await page.locator('.cm-content .cm-line').count()).toBeLessThan(200)
  expect(await markdown(page)).toBe(text)
})

test('a long code fence or comment keeps its context after a jump', async ({ page }) => {
  const lines = '# Not a title\n'.repeat(6000)
  const text = '~~~markdown\n' + lines + '~~~\n\n<!--\n' + lines + '-->\n\n## 正文\n'
  await start(page, text)
  for (const index of [text.indexOf(lines), text.lastIndexOf(lines)]) {
    const pos = index + lines.length / 2 + 2
    await go(page, pos)
    await expect
      .poll(() =>
        page.evaluate((pos) => {
          const view = window.headingEditor.view
          const rect = view.coordsAtPos(pos)
          const node = view.domAtPos(pos).node
          const line = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')
          return (
            !!rect &&
            rect.top >= 0 &&
            rect.bottom <= innerHeight &&
            !!line &&
            !line.classList.contains('qy-heading')
          )
        }, pos),
      )
      .toBe(true)
  }
  await go(page, text.lastIndexOf('正文'))
  await expect(page.locator('.cm-content .qy-h2')).toHaveText('## 正文')
})

async function headingAt(page: Page, pos: number, expected: boolean) {
  await go(page, pos)
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
  await expect
    .poll(() =>
      page.evaluate((pos) => {
        const view = window.headingEditor.view
        const rect = view.coordsAtPos(pos)
        if (!rect || rect.top < 0 || rect.bottom > innerHeight) return null
        const node = view.domAtPos(pos).node
        const line = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')
        return line?.classList.contains('qy-heading')
      }, pos),
    )
    .toBe(expected)
}

test('inserting and deleting long comment delimiters updates titles on both sides', async ({ page }) => {
  const filler = '段落\n\n'.repeat(1400)
  const text =
    '## 之前\n\n  <!--\n' +
    filler +
    '## 首段\n\n说明\n\n' +
    filler +
    '## 后段\n\n-->\n\n' +
    filler +
    '## 之后\n'
  await start(page, text)
  const early = text.indexOf('首段'),
    late = text.indexOf('后段'),
    after = text.indexOf('之后')
  await headingAt(page, text.indexOf('之前'), true)
  await headingAt(page, early, false)
  await headingAt(page, late, false)
  await headingAt(page, after, true)
  await go(page, text.indexOf('说明') + 2)
  await page.keyboard.insertText('-->')
  await headingAt(page, late + 3, true)
  await headingAt(page, early, false)
  await page.keyboard.press('Control+z')
  await headingAt(page, late, false)
  await go(page, text.indexOf('-->') + 3)
  await page.keyboard.press('Backspace')
  await headingAt(page, after - 1, false)
  await page.keyboard.press('Control+z')
  await headingAt(page, after, true)
  await go(page, text.indexOf('<!--'), text.indexOf('<!--') + 4)
  await page.keyboard.press('Backspace')
  await headingAt(page, early - 4, true)
  await page.keyboard.press('Control+z')
  await headingAt(page, early, false)
  expect(await markdown(page)).toBe(text)
})

test('literal comment openers and a fake fence never mask distant headings', async ({ page }) => {
  const filler = '正文\n\n'.repeat(1500)
  const prefix = [
    '<!-- 单行说明 -->',
    '',
    '[链接](https://example.invalid/<!--)',
    '',
    '\x60<!--\x60 是代码',
    '',
    '\\<!--',
    '',
    '    <!--',
    '',
    '~~~html',
    '<!--',
    '~~~',
    '',
    '$$',
    '<!--',
    '$$',
    '',
  ].join('\n')
  const text =
    prefix +
    filler +
    '## 之前\n\n<!--\n~~~text\n' +
    filler +
    '## 注释内\n\n-->\n\n' +
    filler +
    '## 之后\n'
  await start(page, text)
  await headingAt(page, text.indexOf('之前'), true)
  await headingAt(page, text.indexOf('注释内'), false)
  await headingAt(page, text.indexOf('之后'), true)
  expect(await markdown(page)).toBe(text)
})

test('HTML and list context prevent a stray marker from becoming a document-wide comment', async ({
  page,
}) => {
  const filler = '正文\n\n'.repeat(1050)
  const text =
    '<pre>\n' +
    filler +
    '<!--\n</pre>\n\n' +
    filler +
    '## 第一标题\n\n<div>\n<!--\n</div>\n\n' +
    filler +
    '## 第二标题\n\n- item\n\n  <!--\n' +
    filler +
    '## 第三标题\n'
  await start(page, text)
  for (const name of ['第一标题', '第二标题', '第三标题'])
    await headingAt(page, text.indexOf(name), true)
})

test('changing surrounding list context reclassifies a distant comment without editing the marker', async ({
  page,
}) => {
  const text = '- item\n\n  <!--\n' + '正文\n\n'.repeat(3100) + '## 后记\n'
  const pos = text.indexOf('后记')
  await start(page, text)
  await headingAt(page, pos, true)
  await go(page, 0, 2)
  await page.keyboard.press('Backspace')
  await headingAt(page, pos - 2, false)
  await page.keyboard.press('Control+z')
  await headingAt(page, pos, true)
  expect(await markdown(page)).toBe(text)
})

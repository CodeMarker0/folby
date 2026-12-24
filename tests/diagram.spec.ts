import { test, expect } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'

declare global {
  interface Window {
    preview: typeof import('../src/diagrams')
    pane: MarkdownEditor
    switchLanguage: typeof import('../src/i18n').setLocale
  }
}

const samples = [
  'flowchart LR\n A([开始]) --> B{继续吗？}\n B -- 是 --> C[完成]\n B -- 否 --> A',
  'sequenceDiagram\n actor User as 用户\n participant App as 应用\n User->>+App: 开始\n App-->>-User: 确认',
  'classDiagram\n class User {\n +int age\n +getName() string\n }\n User --> Team : belongs',
  'stateDiagram-v2\n [*] --> 等待\n 等待 --> 完成: 确认\n 完成 --> [*]',
  'erDiagram\n USER ||--o{ ORDER : places\n USER {\n string name\n }',
  'gantt\n title 项目\n dateFormat YYYY-MM-DD\n section 第一阶段\n 调研 :a,2026-01-01,3d\n 开发 :b,after a,8d',
  'pie title 销售额\n "北方" : 42\n "南方" : 58',
  'timeline\n title 计划\n 2026 : 发布\n 2027 : 维护',
  'mindmap\n  计划\n    设计\n    开发',
  'journey\n title 工作\n section 早上\n 写作: 5: 我',
]

let external: string[]
let errors: string[]
test.beforeEach(async ({ page, baseURL }) => {
  external = []
  errors = []
  page.context().on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(baseURL!).origin)
      external.push(request.url())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, () => {})
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(`<!doctype html><meta charset="utf-8"><html lang="zh-CN">
    <link rel="icon" href="data:,">
    <style>html,body,#root{margin:0;height:100%}:root{--font-body:system-ui;--font-heading:system-ui;--font-size:17px;--font-mono:monospace;--line-height:1.85;--paper-width:720px;--text:#232423;--muted:#60625e;--accent:#d55436;--border:#e9e9e7;--bg:#fff}</style>
    <body><div id="root"></div></body></html>`)
  await page.evaluate(async () => {
    const root = '/src/'
    window.preview = await import(root + 'diagrams/index.ts')
    const { MarkdownEditor } = await import(root + 'editor/index.ts')
    window.switchLanguage = (await import(root + 'i18n.ts')).setLocale
    window.pane = new MarkdownEditor(document.querySelector('#root')!)
  })
})
test.afterEach(() => {
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('ten Mermaid types render as static images with no external requests', async ({ page }) => {
  const result = await page.evaluate(async (samples) => {
    const output = []
    for (const text of samples) {
      const svg = await window.preview.renderDiagram(text)
      const image = document.createElement('img')
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
      await image.decode()
      output.push({
        dimensions: image.naturalHeight > 0 && image.naturalWidth > 0,
        stable: svg === window.preview.sanitizeDiagram(svg),
        static: !/(?:href|style|on\w+)=|<(?:image|use|foreignObject|script)\b|url\(/i.test(svg),
      })
    }
    return output
  }, samples)
  for (const item of result) expect(item).toEqual({ dimensions: true, stable: true, static: true })
})

test('a tall diagram scrolls with the article at full height', async ({ page }) => {
  const graph = 'flowchart TD\n' + Array.from({ length: 20 }, (_, i) => 'N' + i).join(' --> ')
  const doc = '# 开始\n\n~~~mermaid\n' + graph + '\n~~~\n\n## 下一节\n\n' + '段落\n\n'.repeat(35)
  await page.evaluate((doc) => window.pane.setText(doc, 0), doc)
  const card = page.locator('.qy-diagram')
  await expect(card).toHaveAttribute('data-status', 'ready', { timeout: 9000 })
  const image = card.locator('.qy-diagram-body img')
  await expect(image).toBeVisible()
  const size = await image.evaluate((img) => {
    const body = img.parentElement!
    return {
      image: img.clientHeight,
      body: body.clientHeight,
      scroll: body.scrollHeight,
      width: img.clientWidth,
      viewport: body.clientWidth,
    }
  })
  expect(size.image).toBeGreaterThan(1000)
  expect(size.body).toBeGreaterThanOrEqual(size.image)
  expect(size.scroll).toBeLessThanOrEqual(size.body + 1)
  expect(size.width).toBeLessThanOrEqual(size.viewport)
  await page.mouse.move(610, 420)
  await page.mouse.wheel(0, 450)
  await expect
    .poll(() => page.locator('.cm-scroller').evaluate((el) => el.scrollTop))
    .toBeGreaterThan(200)
  expect(await image.evaluate((img) => img.parentElement!.scrollTop)).toBe(0)
  await page.evaluate((pos) => window.pane.goTo(pos, pos, 'start'), doc.indexOf('## 下一节'))
  await expect(page.locator('.qy-h2')).toBeInViewport()
  expect(await page.evaluate(() => window.pane.text)).toBe(doc)
})

test('diagram zoom, keyboard reset and Esc preview never insert a trailing newline', async ({
  page,
}) => {
  const doc = '~~~mermaid\n' + samples[0] + '\n~~~'
  await page.evaluate((doc) => window.pane.setText(doc), doc)
  const image = page.locator('.qy-diagram img')
  await expect(image).toBeVisible()
  await page.getByRole('button', { name: '放大图表' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const initial = await dialog.locator('output').innerText()
  await page.getByRole('button', { name: '放大', exact: true }).click()
  await expect(dialog.locator('output')).not.toHaveText(initial)
  await page.keyboard.press('0')
  await expect(dialog.locator('output')).toHaveText(initial)
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await image.click()
  await expect(page.locator('.cm-content')).toContainText('flowchart LR')
  await page.keyboard.press('Escape')
  await expect(image).toBeVisible()
  await image.click()
  await page.getByRole('button', { name: '预览图表' }).click()
  await expect(image).toBeVisible()
  expect(await page.evaluate(() => window.pane.text)).toBe(doc)
})

test('switching documents during diagram zoom releases the image and dialog synchronously', async ({
  page,
}) => {
  const doc = '图表\n\n~~~mermaid\n' + samples[0] + '\n~~~\n\n尾声'
  await page.evaluate((text) => window.pane.setText(text), doc)
  await expect(page.locator('.qy-diagram img')).toBeVisible()
  const result = await page.evaluate(() => {
    const editor = window.pane
    const url = editor.view.dom.querySelector<HTMLImageElement>('.qy-diagram img')!.src
    const revoke = URL.revokeObjectURL
    let released = 0
    URL.revokeObjectURL = (value) => {
      if (value === url) released++
      revoke.call(URL, value)
    }
    try {
      editor.view.dom.querySelector<HTMLButtonElement>('.qy-diagram-enlarge')!.click()
      const opened = !!editor.view.dom.querySelector('dialog[open]')
      editor.setText('下一篇')
      return { opened, removed: !editor.view.dom.querySelector('dialog'), released, text: editor.text }
    } finally {
      URL.revokeObjectURL = revoke
    }
  })
  expect(result).toEqual({ opened: true, removed: true, released: 1, text: '下一篇' })
})

test('syntax failures reuse the isolated worker without contaminating a later valid render', async ({
  page,
}) => {
  let workers = 0
  page.on('worker', () => workers++)
  const result = await page.evaluate(async (text) => {
    for (let i = 0; i < 8; i++) {
      try {
        await window.preview.renderDiagram('flowchart LR\nA[' + i)
        return false
      } catch (error) {
        if ((error as { code: string }).code !== 'syntax') return false
      }
    }
    return (await window.preview.renderDiagram(text)).includes('开始')
  }, samples[0])
  expect(result).toBe(true)
  expect(workers).toBe(1)
})

test('a suspended document restores translated controls, query, field selection, cursor, data and undo', async ({
  page,
}) => {
  const original = '第一篇\n\n- [ ] 待办\n\n| 标题 | 内容 |\n|---|---|\n| 甲 | 乙 |\n'
  await page.evaluate((original) => {
    const ed = window.pane
    ed.setText(original)
    ed.goTo(3)
    ed.insert('（1）')
    ed.goTo(1, 3)
    ed.command('replace')
  }, original)
  await page.locator('input[name=search]').fill('第一篇')
  await page.getByRole('button', { name: '区分大小写' }).click()
  await page.locator('input[name=replace]').fill('用户输入示例')
  const state = await page.evaluate(() => {
    const ed = window.pane
    const field = document.querySelector<HTMLInputElement>('input[name=replace]')!
    field.setSelectionRange(1, 3)
    const old = ed.snapshot()
    ed.setText('第二篇', 3)
    ed.insert('不受影响')
    const second = ed.snapshot()
    window.switchLanguage('ja')
    ed.configure({})
    ed.restore(old)
    const replacement = document.querySelector<HTMLInputElement>('input[name=replace]')!
    const result = {
      value: replacement.value,
      range: [replacement.selectionStart, replacement.selectionEnd],
      selection: ed.selection.text,
      doc: ed.text,
      second: second.state.doc.toString(),
    }
    return result
  })
  expect(state).toEqual({
    value: '用户输入示例',
    range: [1, 3],
    selection: '一篇',
    doc: original.replace('第一篇', '第一篇（1）'),
    second: '第二篇不受影响',
  })
  await expect(page.locator('input[name=replace]')).toBeVisible()
  await expect(page.locator('input[name=search]')).toHaveValue('第一篇')
  await expect(page.getByRole('button', { name: '大文字と小文字を区別' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByRole('button', { name: '下に行を挿入' })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  expect(await page.evaluate(() => window.pane.text)).toBe(original)
})

test('only visible fences start a worker, preserve text and expose editable source on click', async ({
  page,
}) => {
  let workers = 0
  page.on('worker', () => workers++)
  const doc = '# 项目\n\n```mermaid\n' + samples[0] + '\n```\n\n尾声'
  await page.evaluate((doc) => window.pane.setText(doc), doc.replace('mermaid', 'txt'))
  expect(workers).toBe(0)
  await page.evaluate((doc) => window.pane.setText(doc), doc)
  const image = page.locator('.qy-diagram img')
  await expect(image).toBeVisible({ timeout: 9000 })
  expect(workers).toBe(1)
  await image.click()
  await expect(page.locator('.cm-content')).toContainText('flowchart LR')
  await page.keyboard.insertText('%% 注释\n')
  await page.keyboard.press('Control+End')
  await expect(image).toBeVisible()
  await page.keyboard.press('Control+z')
  expect(await page.evaluate(() => window.pane.text)).toBe(doc)
  await page.evaluate(() => window.pane.configure({ source: true }))
  await expect(page.locator('.cm-content')).toContainText('```mermaid')
  await page.evaluate(() => window.pane.configure({ source: false }))
  await page.keyboard.press('Control+End')
  await expect(image).toBeVisible()
  expect(workers).toBe(1)
})

test('blocked directives, invalid grammar and excessive diagrams retain their exact code', async ({
  page,
}) => {
  const doc = '前言\n\n~~~mermaid\nflowchart LR\nA --> B\nclick A "https://example.invalid"\n~~~\n\n尾声'
  await page.evaluate((doc) => window.pane.setText(doc), doc)
  await expect(page.locator('.qy-diagram-error, .qy-diagram[data-status=error] pre')).toContainText(
    'example.invalid',
  )
  expect(await page.evaluate(() => window.pane.text)).toBe(doc)
  const result = await page.evaluate(async () => {
    const errors = []
    for (const source of [
      'flowchart LR\nA[',
      'graph LR\n' + Array.from({ length: 170 }, (_, n) => 'A-->A' + n).join('\n'),
      'graph TD\nA[<img src=remote>]',
    ]) {
      try {
        await window.preview.renderDiagram(source)
        errors.push('accepted')
      } catch (error) {
        errors.push((error as { code: string }).code)
      }
    }
    return errors
  })
  expect(result).toEqual(['syntax', 'limit', 'unsafe'])
})

test('dark mode redraw and cancellation leave the render queue usable', async ({ page }) => {
  const result = await page.evaluate(async (text) => {
    const controller = new AbortController()
    const promise = window.preview.renderDiagram(text, { signal: controller.signal })
    controller.abort()
    const aborted = await promise.then(
      () => false,
      (err) => err.name === 'AbortError',
    )
    const light = await window.preview.renderDiagram(text)
    const dark = await window.preview.renderDiagram(text, { theme: 'dark' })
    window.preview.clearDiagramCache()
    return { aborted, distinct: light !== dark }
  }, samples[0])
  expect(result).toEqual({ aborted: true, distinct: true })
})

test('closing an unresponsive worker terminates it and releases the next request', async ({ page }) => {
  await page.clock.install()
  await page.evaluate(() => {
    const original = window.Worker
    window.Worker = class TimeoutWorker {
      postMessage() {}
      terminate() {
        window.Worker = original
      }
    } as unknown as typeof Worker
    document.title = 'Pending'
    window.preview.renderDiagram('graph TD\nA-->B').catch((error) => {
      document.title = error.code
    })
  })
  await page.clock.fastForward(6100)
  expect(await page.title()).toBe('timeout')
  await page.clock.resume()
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.preview.renderDiagram('graph TD\nB-->C').then((svg) => svg.startsWith('<svg')),
      ),
    )
    .toBe(true)
})

test('locale changes refresh the search panel, widgets, labels and errors without touching the source', async ({
  page,
}) => {
  const doc =
    '# 原文\n\n- [ ] 用户输入\n\n| 标题 | 内容 |\n|---|---|\n| 甲 | 乙 |\n\n~~~mermaid\nflowchart LR\nA[\n~~~\n\n尾声'
  await page.evaluate((doc) => {
    const ed = window.pane
    ed.setText(doc)
    ed.command('replace')
  }, doc)
  await page.locator('.qy-find input[name=search]').fill('用户输入')
  await page.locator('.qy-find input[name=replace]').fill('不替换')
  for (const [language, label, task, table, note] of [
    ['en', 'Find', 'Mark complete', 'Insert row below', 'Invalid diagram syntax'],
    ['ja', '検索', '完了にする', '下に行を挿入', '図の構文に誤りがあります'],
    ['zh-CN', '查找', '标记为已完成', '在下方插入行', '图表语法有误'],
  ] as const) {
    await page.evaluate((lang) => {
      window.switchLanguage(lang)
      window.pane.configure({})
    }, language)
    await expect(page.locator('.qy-find input[name=search]')).toHaveAttribute('placeholder', label)
    await expect(page.locator('.qy-find input[name=search]')).toHaveValue('用户输入')
    await expect(page.locator('.qy-find input[name=replace]')).toHaveValue('不替换')
    await expect(page.getByRole('checkbox', { name: task })).toHaveCount(1)
    await expect(page.getByRole('button', { name: table })).toHaveCount(1)
    await expect(page.locator('.qy-diagram-body')).toContainText(note)
    expect(await page.evaluate(() => window.pane.text)).toBe(doc)
  }
})

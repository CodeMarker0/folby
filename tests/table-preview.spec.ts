import { expect, test, type Page } from '@playwright/test'
import type { MarkdownEditor } from '../src/editor'
import { compositionDriver } from './editor.ime'

declare global {
  interface Window {
    tableEditor: MarkdownEditor
    tableEvents: string[]
  }
}

async function mount(page: Page, text: string) {
  await page.goto('/src/editor/editor.css?direct')
  await page.setContent(`<!doctype html>
    <meta charset="utf-8"><link rel="icon" href="data:,">
    <style>
      html,body,#editor{margin:0;height:100%}
      :root{--paper-width:720px;--font-size:17px;--line-height:1.85;--font-body:system-ui;
        --text:#252525;--accent:#c35330;--border:#ddd;--muted:#767676;--bg:#fff}
    </style><div id="editor"></div>`)
  await page.evaluate(async (sample) => {
    const path = '/src/editor/index.ts'
    const mod: typeof import('../src/editor') = await import(path)
    window.tableEvents = []
    window.tableEditor = new mod.MarkdownEditor(document.querySelector('#editor')!, {
      text: sample,
      onLink: (href) => window.tableEvents.push(href),
      resolveImage: (src) => {
        window.tableEvents.push(src)
        return ''
      },
    })
  }, text)
}

const source = (page: Page) => page.evaluate(() => window.tableEditor.text)
const events = (page: Page) => page.evaluate(() => window.tableEvents)

const doc = [
  '# 测试',
  '',
  '| [标题](#测试) | 笔记 |',
  '| :--- | ---: |',
  '| > **[文*档*][Ref]**[^注] | [章节](<资料/新 一章.md> "副标题") |',
  '| [ref][] 与 [REF] | <https://example.org> www.example.org |',
  '',
  '[ref]: https://example.org/first',
  '',
  '[^注]: 注释正文',
].join('\n')

test('table references use the same explicit navigation as ordinary links and footnotes', async ({
  page,
}) => {
  await mount(page, doc)
  const table = page.locator('.qy-table')
  await expect(table.locator('.qy-link')).toHaveText([
    '标题',
    '文档',
    '章节',
    'ref',
    'REF',
    'https://example.org',
    'www.example.org',
  ])
  const link = table.locator('blockquote.qy-quote strong .qy-link')
  await expect(link).toHaveAttribute('title', /https:\/\/example.org\/first/)
  await expect(table.locator('.qy-quote')).toHaveCSS('border-left-width', '3px')
  await expect(table.locator('.qy-note')).toHaveText('注')
  await expect(table.locator('.qy-note')).toHaveAttribute('title', /注释正文/)
  await link.locator('em').click({ modifiers: ['Control'] })
  await table.locator('th .qy-link').click({ modifiers: ['Meta'] })
  await table.getByText('章节', { exact: true }).click({ modifiers: ['Control'] })
  await table.getByText('www.example.org', { exact: true }).click({ modifiers: ['Control'] })
  await expect(table.locator('textarea')).toHaveCount(0)
  expect(await events(page)).toEqual([
    'https://example.org/first',
    '#测试',
    '资料/新 一章.md',
    'https://www.example.org',
  ])
  await table.locator('.qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(doc.indexOf('[^注]:'))
  expect(await source(page)).toBe(doc)
})

test('editing definitions outside the grid updates aliases, unresolved text and note anchors', async ({
  page,
}) => {
  const sample = [
    '---',
    'title: demo',
    '[ref]: https://front.invalid',
    '---',
    '',
    '| [ref] | [二][other][^a] |',
    '| --- | --- |',
    '| 其他 | 内容 |',
    '',
    '    [ref]: https://code.invalid',
    '',
    '~~~md',
    '[other]: https://fence.invalid',
    '[^a]: 错误',
    '~~~',
    '',
  ].join('\n')
  await mount(page, sample)
  const table = page.locator('.qy-table')
  await expect(table.locator('th')).toHaveText(['[ref]', '[二][other][^a]'])
  const edit = (needle: string, insert: string) =>
    page.evaluate(
      ([needle, insert]) => {
        const e = window.tableEditor
        const from = needle ? e.text.lastIndexOf(needle) : e.text.length
        e.view.dispatch({ changes: { from, to: from + needle.length, insert } })
      },
      [needle, insert],
    )
  await edit('', '\n[ref]: first.md\n\n[other]: second.md\n\n[^a]: 一')
  await expect(table.locator('.qy-link')).toHaveText(['ref', '二'])
  await expect(table.locator('.qy-note')).toHaveAttribute('title', /一/)
  await edit('first.md', 'revised.md')
  await edit('一', '更新')
  await expect(table.locator('.qy-note')).toHaveAttribute('title', /更新/)
  await table
    .locator('.qy-link')
    .first()
    .click({ modifiers: ['Control'] })
  expect(await events(page)).toEqual(['revised.md'])
  await edit('[other]: second.md', '')
  await expect(table.locator('th').last()).toHaveText('[二][other]a')
  await table.locator('.qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(
    (await source(page)).indexOf('[^a]: 更新'),
  )
})

test('cell editing preserves Markdown, pipe escaping, nested marks and source-mode selection', async ({
  page,
}) => {
  const original = '> [**红\\|蓝**][key] 与 `[文字](https://code.invalid)`'
  const sample = '起点\n\n| 甲 | 乙 |\n|---|---|\n| ' + original + ' | ==<u>重点</u>== |\n\n[key]: #起点'
  await mount(page, sample)
  const table = page.locator('.qy-table')
  const field = table.locator('textarea')
  await expect(table.locator('.qy-link strong')).toHaveText('红|蓝')
  await expect(table.locator('code')).toHaveText('[文字](https://code.invalid)')
  await expect(table.locator('mark u')).toHaveText('重点')
  await table.locator('.qy-link strong').click()
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(original.replace('\\|', '|'))
  expect(await events(page)).toEqual([])
  await field.evaluate((input: HTMLTextAreaElement) => {
    const pos = input.value.indexOf('key')
    input.setSelectionRange(pos, pos + 3)
    window.tableEditor.configure({ source: true })
  })
  expect(await page.evaluate(() => window.tableEditor.selection.text)).toBe('key')
  expect(await source(page)).toBe(sample)
  await page.evaluate(() => {
    window.tableEditor.goTo(0)
    window.tableEditor.configure({ source: false })
  })
  await table.locator('.qy-link').click()
  await field.fill('> [新|文](#起点)')
  await field.press('Tab')
  await expect(table.locator('.qy-quote .qy-link')).toHaveText('新|文')
  expect(await source(page)).toBe(sample.replace(original, '> [新\\|文](#起点)'))
  await field.press('Escape')
  await page.evaluate(() => window.tableEditor.command('undo'))
  expect(await source(page)).toBe(sample)
  await expect(table.locator('.qy-link strong')).toHaveText('红|蓝')
})

test('an Enter-created table keeps focus and edits when its header link is followed', async ({
  page,
}) => {
  const header = '| [表头][ref] | >见脚注[^1] |'
  const sample = header + '\n\n[ref]: #目标\n\n[^1]: 备注'
  await mount(page, sample)
  await page.evaluate((position) => window.tableEditor.goTo(position), header.length)
  await page.keyboard.press('Enter')
  const table = page.locator('.qy-table')
  const field = table.locator('td').first().locator('textarea')
  await expect(field).toBeFocused()
  await page.keyboard.insertText('> 2026 [正文][ref]')
  const text = await source(page)
  await table.locator('th .qy-link').click({ modifiers: ['Control'] })
  expect(await events(page)).toEqual(['#目标'])
  await expect(field).toBeFocused()
  await field.press('Tab')
  await expect(table.locator('td .qy-link')).toHaveText('正文')
  await expect(table.locator('.qy-quote')).toHaveText(['见脚注1', '2026 正文'])
  await table.locator('th .qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(text.indexOf('[^1]:'))
  expect(await source(page)).toBe(text)
})

test('table preview leaves code, comparisons, escaped markers, images and unsafe targets inert', async ({
  page,
}) => {
  const sample = [
    '| 字面量 | 内容 |',
    '| --- | --- |',
    '| ``[ref] `x` `` | >10 |',
    '| \\> 文字 | >= 5 |',
    '| <img src="x" onerror="throw 1"> | ![图](https://images.invalid/pic.png) |',
    '| [危险](javascript:alert(1)) | [编码](java%73cript%3Aevil) |',
    '| [远端](//example.org/x.md) | [磁盘](file:///tmp/a.md) |',
    '| [未定义][no] | [无](data:text/html,foo) |',
    '',
    '[ref]: https://example.org',
  ].join('\n')
  await mount(page, sample)
  const table = page.locator('.qy-table')
  await expect(table.locator('td')).toHaveCount(12)
  await expect(table.locator('img,script,a,.qy-link,.qy-note,.qy-quote,[onerror]')).toHaveCount(0)
  await expect(table.locator('td').nth(2)).toHaveText('> 文字')
  await expect(table.locator('td').nth(4)).toHaveText('<img src="x" onerror="throw 1">')
  await expect(table.locator('td').nth(10)).toHaveText('[未定义][no]')
  await expect(table.locator('.qy-image-error')).toHaveText('图')
  expect(await source(page)).toBe(sample)
  // The editor consults the permission-aware resolver for a cached copy.
  expect(await events(page)).toEqual(['https://images.invalid/pic.png'])
})

test('table aliases resolve outside the long-manuscript viewport and stay usable in read-only mode', async ({
  page,
}) => {
  const sample =
    doc.slice(0, doc.indexOf('[ref]:')) +
    '段落\n\n'.repeat(3500) +
    '[ref]: https://example.org\n\n[^注]: 尾注'
  await mount(page, sample)
  await page.evaluate(() => window.tableEditor.configure({ readOnly: true }))
  const table = page.locator('.qy-table')
  await table.locator('strong .qy-link').click()
  await expect(table.locator('textarea')).toHaveCount(0)
  await table.locator('strong .qy-link').click({ modifiers: ['Control'] })
  expect(await events(page)).toEqual(['https://example.org'])
  await table.locator('.qy-note').click({ modifiers: ['Control'] })
  expect(await page.evaluate(() => window.tableEditor.selection.from)).toBe(sample.indexOf('[^注]:'))
  expect(await source(page)).toBe(sample)
})

test('IME cancel and commit inside a link keep the rest of the table intact', async ({ page }) => {
  await mount(page, doc)
  const { candidate: preedit, commit } = await compositionDriver(page)
  const table = page.locator('.qy-table')
  await table.locator('.qy-quote .qy-link').click()
  const field = table.locator('textarea')
  await field.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(5, 9))
  const original = await field.inputValue()
  expect(original.slice(5, 9)).toBe('文*档*')
  await preedit('nihao')
  expect(await source(page)).toBe(doc)
  await preedit('')
  await expect(field).toHaveValue(original)
  await field.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(5, 9))
  await preedit('nihao')
  await commit('你好')
  await field.press('Tab')
  await expect(table.locator('.qy-quote .qy-link')).toHaveText('你好')
  expect(await source(page)).toBe(doc.replace('文*档*', '你好'))
  await field.press('Escape')
  await page.evaluate(() => window.tableEditor.command('undo'))
  expect(await source(page)).toBe(doc)
})

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWMwatryHwAEugJoIULKMgAAAABJRU5ErkJggg=='
const illustrated = [
  '开头',
  '',
  '| 前缀\\| ![山](<图 集/雪.png> "标题") | $x^2$ |',
  '| --- | --- |',
  '| > [![湖][ref]](#湖) | > $$ \\frac{a}{b} $$ |',
  '| ![](' + png + ') | 距离 $\\|x-y\\|$ |',
  '',
  '[ref]: lake.png',
].join('\n')

declare global {
  interface Window {
    mediaRequests: { src: string; signal: AbortSignal }[]
    resolveSlow: () => void
    approvedImage?: boolean
    captureTablePdf: (name: string) => Promise<null>
    observedImages: () => number
  }
}

async function withMedia(page: Page, text: string) {
  await mount(page, '')
  await page.evaluate(
    ({ text, png }) => {
      window.mediaRequests = []
      window.tableEditor.configure({
        resolveImage(src, signal) {
          window.mediaRequests.push({ src, signal })
          if (src === 'slow.png')
            return new Promise<string>((resolve) => {
              window.resolveSlow = () => resolve(png)
            })
          if (/^https:/.test(src) && window.approvedImage === false) return src
          return png
        },
      })
      window.tableEditor.setText(text)
    },
    { text, png },
  )
}
const activeImages = (page: Page) =>
  page.evaluate(() => window.mediaRequests.filter((r) => !r.signal.aborted).map((r) => r.src))

test('cell images, reference aliases and math share body behavior while clicks edit the cell', async ({
  page,
}) => {
  await withMedia(page, illustrated)
  const table = page.locator('.qy-table')
  await expect(table.locator('img[src]')).toHaveCount(3)
  await expect(table.locator('img').first()).toHaveAttribute('alt', '山')
  await expect(table.locator('img').nth(1)).toHaveAttribute('alt', '湖')
  await expect(table.locator('img').last()).toHaveAttribute('alt', '')
  await expect(table.locator('.katex annotation')).toHaveText(['x^2', '\\frac{a}{b}', '|x-y|'])
  await expect(table.locator('.qy-quote .katex-display')).toHaveCount(1)
  expect(await table.locator('.qy-math-block').evaluate((el) => getComputedStyle(el).overflowY)).toBe(
    'hidden',
  )
  // Reference definitions can resolve after inline images.
  expect((await activeImages(page)).sort()).toEqual(['图 集/雪.png', 'lake.png', png].sort())
  const image = table.locator('img[alt="湖"]')
  await image.click({ modifiers: ['Control'] })
  expect(await events(page)).toEqual(['#湖'])
  expect(await image.evaluate((el) => window.tableEditor.imageRange(el))).toBeUndefined()
  await image.click()
  const field = table.locator('textarea')
  await expect(field).toHaveValue('> [![湖][ref]](#湖)')
  expect(await activeImages(page)).toEqual(['图 集/雪.png', png])
  await field.press('Tab')
  await expect(field).toHaveValue('> $$ \\frac{a}{b} $$')
  await field.press('Escape')
  await table.locator('.katex').first().click()
  await expect(field).toHaveValue('$x^2$')
  await field.press('Escape')
  expect(await source(page)).toBe(illustrated)
})

test('editing an earlier cell or the document before the table keeps image upload ranges exact', async ({
  page,
}) => {
  const sample =
    '说明\n\n| 字段 | 内容 |\n|---|---|\n| 缩略图 | a\\|b ![小](one.png) ![大](<two 2.png>) |'
  await withMedia(page, sample)
  const table = page.locator('.qy-table')
  const image = table.locator('img[alt="大"]')
  await table.locator('td').first().click()
  await table.locator('textarea').fill('另一张图片')
  await table.locator('textarea').press('Escape')
  await page.evaluate(() =>
    window.tableEditor.view.dispatch({ changes: { from: 0, insert: '第一段🌱\n\n' } }),
  )
  const text = await source(page)
  expect(await image.evaluate((el) => window.tableEditor.imageRange(el))).toEqual({
    from: text.indexOf('![大]'),
    to: text.indexOf('.png>)') + 6,
    urlFrom: text.indexOf('<two'),
    urlTo: text.indexOf('.png>)') + 5,
    source: 'two 2.png',
  })
  expect(await page.evaluate(() => window.mediaRequests.length)).toBe(2)
})

test('aborts obsolete cell images on typing, reference changes, mode switches and editor disposal', async ({
  page,
}) => {
  const sample =
    '开头\n\n| 来源 | 备注 |\n|---|---|\n| ![旧](slow.png) | ![引用][id] |\n\n[id]: first.png'
  await withMedia(page, sample)
  const table = page.locator('.qy-table')
  await table.locator('td').first().click()
  const field = table.locator('textarea')
  await field.fill('![新](now.png)')
  await field.press('Escape')
  await page.evaluate(() => window.resolveSlow())
  await expect(table.locator('img[alt="新"][src]')).toHaveCount(1)
  await expect(table.locator('img[alt="旧"]')).toHaveCount(0)
  expect(await activeImages(page)).toEqual(['first.png', 'now.png'])
  await page.evaluate(() => {
    const e = window.tableEditor
    e.view.dispatch({
      changes: { from: e.text.indexOf('first.png'), to: e.text.length, insert: 'next.png' },
    })
  })
  await expect.poll(() => activeImages(page)).toEqual(['now.png', 'next.png'])
  await page.evaluate(() => window.tableEditor.configure({ source: true }))
  expect(await activeImages(page)).toEqual([])
  await page.evaluate(() => window.tableEditor.configure({ source: false }))
  await expect(table.locator('img[src]')).toHaveCount(2)
  await page.evaluate(() => window.tableEditor.destroy())
  expect(await activeImages(page)).toEqual([])
})

test('table images use the shell resolver for HTTPS and never fetch a raw URL in the browser', async ({
  page,
}) => {
  const remote = 'https://cdn.example.org/picture.png'
  const network: string[] = []
  await page.route('https://cdn.example.org/**', (route) => {
    network.push(route.request().url())
    return route.abort()
  })
  const sample =
    '说明\n\n![正文](' +
    remote +
    ')\n\n| 远程 | 引用 |\n|---|---|\n| ![甲](' +
    remote +
    ') | ![乙][link] |\n\n[link]: ' +
    remote
  await withMedia(page, sample)
  const table = page.locator('.qy-table')
  await expect(table.locator('img[src^="data:image/png"]')).toHaveCount(2)
  await expect(page.locator('.cm-line img[alt="正文"]')).toHaveAttribute('src', png)
  expect(await activeImages(page)).toEqual([remote, remote, remote])
  await page.evaluate((url) => {
    window.approvedImage = false
    window.tableEditor.refreshImage(url)
  }, remote)
  await expect(table.locator('.qy-image-error')).toHaveText(['甲', '乙'])
  await expect(page.locator('.cm-line .qy-image-error')).toHaveText('正文')
  await page.evaluate((url) => {
    window.approvedImage = true
    window.tableEditor.refreshImage(url)
  }, remote)
  await expect(table.locator('img[src^="data:image/png"]')).toHaveCount(2)
  expect(network).toEqual([])
  expect(await source(page)).toBe(sample)
})

test('prices, incomplete dollar markers and code stay literal alongside valid and invalid formulas', async ({
  page,
}) => {
  const sample = [
    '| 摘记 | 公式 |',
    '|---|---|',
    '| $5 and $6, $a+b$ | `$X$ $$Y$$` |',
    '| $$ | $$$$ |',
    '| \\$5 | 保留 $$x$$ 原文 |',
    '| $\\notARealMacro{z}$ | $$x \\| y$$ |',
    '| $\\includegraphics{https://blocked.invalid/pic.png}$ | `![图](x.png)` |',
  ].join('\n')
  await withMedia(page, sample)
  const table = page.locator('.qy-table')
  await expect(table.locator('.qy-formula-error')).toContainText('\\notARealMacro')
  await expect(table.locator('td').first()).toContainText('$5 and $6, ')
  await expect(table.locator('td').nth(1)).toHaveText('$X$ $$Y$$')
  await expect(table.locator('td').nth(5)).toHaveText('保留 $$x$$ 原文')
  await expect(table.locator('.katex-display annotation')).toHaveText('x | y')
  await expect(table.locator('img,script,iframe')).toHaveCount(0)
  expect(await activeImages(page)).toEqual([])
  expect(await source(page)).toBe(sample)
})

test('the print article has the same decoded table images and formulas as the editor', async ({
  page,
  browserName,
}) => {
  await withMedia(page, illustrated)
  await expect(page.locator('.qy-table img[src]')).toHaveCount(3)
  await expect(page.locator('.qy-table .katex')).toHaveCount(3)
  let captured = false
  await page.exposeFunction('captureTablePdf', async () => {
    await page.emulateMedia({ media: 'print' })
    const table = page.locator('#folby-pdf table')
    await expect(table.locator('img[src^="data:image/png"]')).toHaveCount(3)
    expect(
      await table
        .locator('img')
        .evaluateAll((items: HTMLImageElement[]) => items.map((img) => [img.alt, img.naturalWidth])),
    ).toEqual([
      ['山', 1],
      ['湖', 1],
      ['', 1],
    ])
    await expect(table.locator('.katex')).toHaveCount(3)
    await expect(table.locator('blockquote .katex-display')).toHaveCount(1)
    await expect(table.locator('math mfrac')).toHaveCount(1)
    if (browserName === 'chromium') {
      const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true })
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
      expect(bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
    }
    captured = true
    await page.emulateMedia({ media: 'screen' })
    return null
  })
  const outcome = await page.evaluate(
    async ({ sample, png }) => {
      const modulePath = '/src/publish/index.ts'
      const { printMarkdown }: typeof import('../src/publish') = await import(modulePath)
      return printMarkdown(sample, {
        resolveImage: async () => png,
        validateDataImage: async (url) => url === png,
        exportPdf: window.captureTablePdf,
      })
    },
    { sample: illustrated, png },
  )
  expect(outcome.warnings).toEqual([])
  expect(captured).toBe(true)
  await expect(page.locator('#folby-pdf,iframe')).toHaveCount(0)
  expect(await source(page)).toBe(illustrated)
})

test('long tables resolve HTTPS previews near the viewport and release all queued observations', async ({
  page,
}) => {
  await page.setViewportSize({ width: 940, height: 550 })
  await withMedia(page, '')
  const count = 120
  const image = (i: number) => 'https://cdn.example.org/' + i + '.png'
  const lines = Array.from({ length: count }, (_, i) => '| ' + i + ' | ![](' + image(i) + ') |')
  const sample = '开头\n\n| 行 | 网络图片 |\n|---|---|\n' + lines.join('\n') + '\n\n结尾'
  await page.evaluate((source) => {
    const waiting = new Set<Element>()
    const { observe, unobserve } = IntersectionObserver.prototype
    IntersectionObserver.prototype.observe = function (el) {
      if (el.matches('.qy-image')) waiting.add(el)
      observe.call(this, el)
    }
    IntersectionObserver.prototype.unobserve = function (el) {
      waiting.delete(el)
      unobserve.call(this, el)
    }
    window.observedImages = () => waiting.size
    window.tableEditor.setText(source)
  }, sample)
  const boxes = page.locator('.qy-table .qy-image')
  await expect(boxes).toHaveCount(count)
  await expect(boxes.first().locator('img')).toHaveAttribute('src', png)
  const initial = await activeImages(page)
  expect(initial).toContain(image(0))
  expect(initial.length).toBeLessThan(40)
  expect(await page.evaluate(() => window.observedImages())).toBeGreaterThan(70)
  await boxes.nth(85).scrollIntoViewIfNeeded()
  await expect(boxes.nth(85).locator('img')).toHaveAttribute('src', png)
  const after = await activeImages(page)
  expect(after).toContain(image(85))
  expect(after).not.toContain(image(45))
  await page.evaluate(() => window.tableEditor.configure({ source: true }))
  expect(await activeImages(page)).toEqual([])
  expect(await page.evaluate(() => window.observedImages())).toBe(0)
})

import { test, expect } from '@playwright/test'

declare global {
  interface Window {
    pdfModule: typeof import('../src/publish')
    pdfCapture: (suggestion: string) => Promise<string | null>
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true')
  await page.evaluate(async () => {
    const entry = '/src/publish/index.ts'
    window.pdfModule = await import(entry)
  })
})

test('a near-full A4 page does not spill the article bottom padding onto a blank page', async ({
  page,
  browserName,
}) => {
  await page.exposeFunction('pdfCapture', async () => {
    await page.emulateMedia({ media: 'print' })
    const stage = page.locator('#folby-pdf')
    // A4 has 263 mm of content space. With 4 mm at the top this leaves
    // 2 mm at the bottom, less than the screen article's extra 4 mm.
    await stage.locator('article > p').evaluate((line) => {
      line.style.height = '257mm'
      line.style.margin = '0'
    })
    if (browserName === 'chromium') {
      const pdf = await page.pdf({ preferCSSPageSize: true, displayHeaderFooter: false })
      expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
    }
    await expect(stage.locator('body')).toHaveCSS('padding-bottom', '0px')
    return null
  })
  await page.evaluate(() => window.pdfModule.printMarkdown('One page', { exportPdf: window.pdfCapture }))
})

test('PDF staging prints the full article, with no editor UI, and releases it on completion', async ({
  page,
  browserName,
}) => {
  const original = await page.title()
  let suggestion = ''
  let pages = 0
  const source =
    '\ufeff---\ntitle: unpublished\n---\n\n# **山河** / Travel\n\n' +
    '首段 formula $E=mc^2$.\n\n~~~mermaid\nflowchart LR\n A[起草] --> B[发布]\n~~~\n\n' +
    Array.from({ length: 100 }, (_, n) => 'Paragraph ' + n + ' 测试内文。').join('\n\n') +
    '\n\n文章结束。'
  await page.exposeFunction('pdfCapture', async (name: string) => {
    suggestion = name
    await page.emulateMedia({ media: 'print' })
    const frame = page.locator('#folby-pdf')
    await expect(frame.locator('article h1')).toHaveText('山河 / Travel')
    await expect(frame.locator('.katex')).toBeVisible()
    await expect(frame.locator('.diagram img')).toBeVisible()
    await expect(frame.locator('article p').last()).toHaveText('文章结束。')
    await expect(page.locator('#toolbar')).not.toBeVisible()
    await expect(page.locator('.cm-editor')).not.toBeVisible()
    expect(await frame.evaluate((e) => e.getBoundingClientRect().height)).toBeGreaterThan(2200)
    if (browserName === 'chromium') {
      const data = await page.pdf({
        preferCSSPageSize: true,
        displayHeaderFooter: false,
        printBackground: true,
      })
      expect(data.subarray(0, 5).toString()).toBe('%PDF-')
      pages = (data.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length
    }
    await page.emulateMedia({ media: 'screen' })
    return name
  })
  const result = await page.evaluate(
    (source) =>
      window.pdfModule.printMarkdown(source, {
        sourceName: 'Private title.md',
        font: 'serif',
        exportPdf: window.pdfCapture,
      }),
    source,
  )
  expect(suggestion).toBe('山河 Travel.pdf')
  expect(result).toEqual({ warnings: [], path: suggestion })
  if (browserName === 'chromium') expect(pages).toBeGreaterThanOrEqual(3)
  await expect(page.locator('#folby-pdf, iframe[title="打印文档"]')).toHaveCount(0)
  await expect(page.locator('#toolbar')).toBeVisible()
  await expect(page).toHaveTitle(original)
})

test('PDF picker cancellation, errors and concurrent changes restore exactly the intended title', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { printMarkdown } = window.pdfModule
    const original = document.title
    const attempted: string[] = []
    const canceled = await printMarkdown('正文', {
      sourceName: '文件名.v2.md',
      exportPdf: async (name) => {
        attempted.push(name)
        return null
      },
    })
    const restored = document.title === original
    let error = ''
    try {
      await printMarkdown('# 新文稿', {
        exportPdf: async (name) => {
          attempted.push(name)
          document.title = '另一个标签'
          throw new Error('picker failed')
        },
      })
    } catch (reason) {
      error = (reason as Error).message
    }
    return {
      attempted,
      canceled,
      restored,
      error,
      final: document.title,
      frames: document.querySelectorAll('#folby-pdf,iframe[title="打印文档"]').length,
    }
  })
  expect(result).toEqual({
    attempted: ['文件名.v2.pdf', '新文稿.pdf'],
    canceled: { warnings: [], path: null },
    restored: true,
    error: 'picker failed',
    final: '另一个标签',
    frames: 0,
  })
})

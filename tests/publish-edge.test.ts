// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { exportHtml, printMarkdown } from '../src/publish'
import { setLocale } from '../src/i18n'
import { productName } from '../src-tauri/tauri.conf.json'

vi.mock('../src/publish/article.css?raw', async () => {
  const { readFileSync } = await import('node:fs')
  return { default: readFileSync('src/publish/article.css', 'utf8') }
})
vi.mock('../src/publish/dark.css?raw', async () => {
  const { readFileSync } = await import('node:fs')
  return { default: readFileSync('src/publish/dark.css', 'utf8') }
})

function page(html: string) {
  return new DOMParser().parseFromString(html, 'text/html')
}

describe('portable publication edge cases', () => {
  it.each([
    ['zh-CN', '目录', '已完成', '未嵌入', '保护隐私'],
    ['en', 'Contents', 'Completed', 'not embedded', 'privacy'],
    ['ja', '目次', '完了', '埋め込みなし', 'プライバシー'],
  ] as const)(
    'localizes output and warnings in %s without translating source',
    async (locale, contents, completed, omitted, privacy) => {
      setLocale(locale)
      try {
        const { html, warnings } = await exportHtml(
          '# 原文\n\n## 京都\n\n- [x] 原文\n\n## Paris\n\n![山川 <x>](https://example.com/img.png)',
        )
        const doc = page(html)
        expect(doc.documentElement.lang).toBe(locale)
        expect(doc.querySelector('meta[name=generator]')?.getAttribute('content')).toBe(productName)
        expect(doc.querySelector('summary')?.textContent).toBe(contents)
        expect(doc.querySelector('input')?.getAttribute('aria-label')).toBe(completed)
        expect(doc.title).toBe('原文')
        expect(doc.querySelector('.missing')?.textContent).toContain('山川 <x>')
        expect(doc.querySelector('.missing')?.textContent).toContain(omitted)
        expect(doc.querySelector('x')).toBeNull()
        expect(warnings.join()).toContain(privacy)
        expect(warnings.join()).not.toContain('{count}')
      } finally {
        setLocale('zh-CN')
      }
    },
  )
  it('prefers regional Japanese glyphs in prose, headings and code', async () => {
    const doc = page((await exportHtml('# 文字\n\n符号', { lang: 'ja-JP', font: 'serif' })).html)
    const css = doc.querySelector('style')!.textContent!
    const values = /:root:lang\(ja\)\s*\{([^}]+)\}/.exec(css)?.[1] || ''
    expect(doc.documentElement.lang).toBe('ja-JP')
    expect(values).toContain('Noto Sans CJK JP')
    expect(values).toContain('Noto Serif CJK JP')
    expect(values).toContain('Noto Sans Mono CJK JP')
    expect(values).not.toContain('CJK SC')
  })

  it('uses static CSS colors even when light-dark() is unavailable', async () => {
    for (const theme of ['light', 'dark', 'paper', 'auto', 'system'] as const) {
      const { html } = await exportHtml('==正文==', { theme })
      const css = page(html).querySelector('style')!.textContent!
      expect(css).not.toContain('light-dark(')
      expect(css).toContain('--paper: #fff;')
      expect(css).toContain('--marker: #ffedae;')
      const night = theme === 'dark' || theme === 'auto' || theme === 'system'
      expect(css.includes('--paper: #20211f;')).toBe(night)
      if (night) {
        const screenCondition =
          theme === 'dark' ? '@media screen {' : '@media screen and (prefers-color-scheme: dark) {'
        expect(css.lastIndexOf(screenCondition)).toBeGreaterThan(css.indexOf('@media print'))
      }
    }
  })

  it('preserves full long headings and keeps generated fragment identifiers compact', async () => {
    const prefix = '长题'.repeat(2048)
    const first = prefix + '夏'
    const second = prefix + '冬'
    const { html } = await exportHtml(
      ['# 文集', '## ' + first, '## ' + second, '[跳转](#' + second + ')'].join('\n\n'),
    )
    const doc = page(html)
    const [summer, winter] = Array.from(doc.querySelectorAll('h2'))
    expect(summer.textContent).toBe(first)
    expect(winter.textContent).toBe(second)
    expect(summer.id).not.toBe(winter.id)
    expect(winter.id.length).toBeLessThan(128)
    expect(doc.querySelector('p a')?.getAttribute('href') === '#' + winter.id).toBe(true)
    expect(doc.querySelector('nav li:last-child a')?.getAttribute('href') === '#' + winter.id).toBe(true)
  })

  it('disambiguates punctuation and emoji and honors links copied from exported pages', async () => {
    const { html } = await exportHtml(
      [
        '# 云图',
        '## A+B',
        '## A/B',
        '## 🌙',
        '## ☀',
        '## Café',
        '[斜线](#A%2FB) [阳光](#☀) [组合字符](#Cafe%CC%81) [导出链接](#h-ab-1)',
      ].join('\n\n'),
    )
    const doc = page(html)
    const targetLabels = Array.from(
      doc.querySelectorAll('p a'),
      (a) => doc.getElementById(a.getAttribute('href')!.slice(1))?.textContent,
    )
    expect(targetLabels).toEqual(['A/B', '☀', 'Café', 'A/B'])
  })

  it('leaves markup inside longer code fences literal, even when the body is not highlighted', async () => {
    const bigLine = 'abc'.repeat(45000)
    const block = [
      '```rust',
      '## 不是目录项',
      '<script>unsafe()</script>',
      '![外部](https://example.com/a.jpg)',
      '```',
      bigLine,
      '',
    ].join('\n')
    const { html, warnings } = await exportHtml('````markdown\n' + block + '````\n\n~~~txt\n$$x$$\n~~~')
    const doc = page(html)
    expect(warnings).toEqual([])
    expect(doc.querySelectorAll('pre')).toHaveLength(2)
    expect(doc.querySelector('pre code')?.textContent === block).toBe(true)
    expect(doc.querySelector('h2,img,script,nav,.katex')).toBeNull()
  })

  it('preserves linked images, lists, tables and endnotes across sanitization batches', async () => {
    const first = 'data:image/png;base64,QUFB'
    const second = 'data:image/png;base64,QkJC'
    const source = [
      '# 图文笔记',
      '![甲](a.png)',
      '## 第一节',
      '1. > [链接](https://example.com)',
      '   >',
      '   > - 项目',
      ...Array.from({ length: 360 }, (_, i) => String(i + 2) + '. **项目**'),
      '',
      '## 第二节',
      '| 标题 | 说明 |',
      '| --- | --- |',
      ...Array.from({ length: 300 }, (_, i) => '| ' + i + ' | <script>文字</script> |'),
      '',
      '[![乙](b.png)](#第一节)',
      '',
      '注释[^1] 与注释[^2]。',
      '',
      '[^1]: ==注释甲==',
      '[^2]: [链接](#第二节)',
    ].join('\n')
    const { html, warnings } = await exportHtml(source, {
      resolveImage: async (name) => (name === 'a.png' ? first : second),
    })
    const doc = page(html)
    expect(warnings).toEqual([])
    expect(Array.from(doc.images, (item) => item.src)).toEqual([first, second])
    expect(doc.querySelector('script,[data-image]')).toBeNull()
    expect(doc.querySelectorAll('article > ol > li')).toHaveLength(361)
    expect(doc.querySelector('ol blockquote ul li')?.textContent?.trim()).toBe('项目')
    expect(doc.querySelectorAll('tbody tr')).toHaveLength(300)
    expect(doc.querySelector('tbody tr:last-child td')?.textContent).toBe('299')
    expect(doc.querySelector<HTMLImageElement>('a[href="#h-第一节"] img')?.alt).toBe('乙')
    expect(doc.querySelectorAll('.footnote-ref')).toHaveLength(2)
    expect(doc.querySelector('.footnotes mark')?.textContent).toBe('注释甲')
    expect(doc.querySelector('.footnotes a[href="#h-第二节"]')).not.toBeNull()
  })

  it('processes queued cancellation between full outer blocks of long articles', async () => {
    const controller = new AbortController()
    const updates: number[] = []
    const pending = exportHtml('正文\n\n'.repeat(1200), {
      signal: controller.signal,
      onProgress(phase, current, total) {
        if (phase !== 'render') return
        updates.push(current / total)
        if (current === 0) setTimeout(() => controller.abort(), 0)
      },
    })
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(updates[0]).toBe(0)
    expect(updates).not.toContain(1)
  })

  it('releases a pending print frame on cancellation', async () => {
    const controller = new AbortController()
    const observer = new MutationObserver(() => {
      if (document.body.querySelector('iframe')) controller.abort()
    })
    observer.observe(document.body, { childList: true })
    try {
      await expect(printMarkdown('# 取消打印', { signal: controller.signal })).rejects.toMatchObject({
        name: 'AbortError',
      })
      expect(document.body.querySelector('iframe')).toBeNull()
    } finally {
      observer.disconnect()
    }
  })

  it('preserves long HTTPS links while keeping long remote image URLs out of the page', async () => {
    const link = 'https://example.com/docs/' + 'x'.repeat(95000) + '?a=b&c=def'
    const img = 'https://images.example.com/' + 'a'.repeat(200000) + '.jpg'
    const read = vi.fn(async () => '')
    const { html, warnings } = await exportHtml('[标签](' + link + ')\n\n![照片](' + img + ')', {
      resolveImage: read,
    })
    const doc = page(html)
    expect(doc.querySelector('a')?.getAttribute('href') === link).toBe(true)
    expect(html.includes('images.example.com')).toBe(false)
    expect(read).not.toHaveBeenCalled()
    expect(warnings).toHaveLength(1)
  })
})

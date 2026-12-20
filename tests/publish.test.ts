// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { exportHtml } from '../src/publish'
import fontLicense from '../src/publish/FONT-LICENSE.txt?raw'

// Vitest stubs CSS imports by default, including ?raw. Read the same stylesheet
// as the Vite production build so we can inspect the rewritten font sources.
vi.mock('/node_modules/katex/dist/katex.min.css?raw', async () => {
  const { readFileSync } = await import('node:fs')
  return { default: readFileSync('node_modules/katex/dist/katex.min.css', 'utf8') }
})

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvCvgAAAABJRU5ErkJggg=='

describe('standalone HTML', () => {
  it('preserves Chinese titles, makes nested unique links and keeps the title out of the outline', async () => {
    const { html } = await exportHtml(
      '# 云南 **以南**\n\n## 雨 后\n\n### 树\n\n## 雨 后\n\n## 雨 后-1\n\n[去雨后](#雨-后)',
    )
    const page = parse(html)
    expect(page.title).toBe('云南 以南')
    const headings = page.querySelectorAll('h1, h2, h3')
    expect(new Set(Array.from(headings, (h) => h.id)).size).toBe(5)
    const links = page.querySelectorAll('nav a')
    expect(links).toHaveLength(4)
    for (const link of links) {
      const id = link.getAttribute('href')!.slice(1)
      expect(page.getElementById(id)?.textContent).toBe(link.textContent)
    }
    expect(page.querySelector('nav ol ol a')?.textContent).toBe('树')
    expect(page.querySelector('article p a')?.getAttribute('href')).toBe('#h-雨-后')
    expect(page.querySelector('h1 + nav')).toBeTruthy()
  })

  it('honors title, empty documents and an explicitly hidden outline', async () => {
    const page = parse(
      (await exportHtml('## A\n\n## B', { title: 'My Draft', toc: false, theme: 'dark' })).html,
    )
    expect(page.documentElement.dataset.theme).toBe('dark')
    expect(page.title).toBe('My Draft')
    expect(page.querySelector('nav')).toBeNull()
    expect(parse((await exportHtml('')).html).querySelector('article')?.textContent).toBe('')
  })

  it('skips actual front matter without removing a leading thematic break', async () => {
    const page = parse((await exportHtml('\uFEFF---\r\nauthor: secret\r\n---\r\n# Hello')).html)
    expect(page.title).toBe('Hello')
    expect(page.body.textContent).not.toContain('secret')
    const prose = parse((await exportHtml('---\n\n雨中听鸟\n\n---\n')).html)
    expect(prose.querySelectorAll('hr')).toHaveLength(2)
    expect(prose.body.textContent).toContain('雨中听鸟')
  })

  it('supports GFM, highlights, task lists, underline, footnotes, and safe highlighted code', async () => {
    const markdown = [
      '- [x] 已完成',
      '- [ ] 待处理',
      '  - [X] 子项',
      '',
      '| 甲 | 乙 |',
      '| :- | -: |',
      '| 1 | 2 |',
      '',
      '==荧光 **笔**==，~~划掉~~，<u>划线</u>，引用[^a] 与再次引用[^a]。',
      '',
      '`==纯文本==` 和 \\==字面量==。',
      '',
      '```rust',
      'fn main() { println!("<script>") }',
      '```',
      '',
      '```not-a-language',
      '<img onerror=bad>',
      '```',
      '',
      '[^a]: 山脊。',
    ].join('\n')
    const { html, warnings } = await exportHtml(markdown)
    expect(warnings).toEqual([])
    const page = parse(html)
    expect(page.querySelectorAll('input:checked:disabled')).toHaveLength(2)
    expect(page.querySelectorAll('input:not(:checked):disabled')).toHaveLength(1)
    expect(page.querySelector<HTMLTableCellElement>('td:last-child')?.style.textAlign).toBe('right')
    expect(page.querySelectorAll('mark')).toHaveLength(1)
    expect(page.querySelector('mark strong')?.textContent).toBe('笔')
    expect(page.querySelector('u')?.textContent).toBe('划线')
    expect(page.querySelectorAll('.footnote-ref a')).toHaveLength(2)
    expect(page.querySelectorAll('.footnote-backref')).toHaveLength(2)
    expect(page.querySelector('section.footnotes')?.textContent).toContain('山脊。')
    expect(page.querySelector('.hljs-keyword')?.textContent).toBe('fn')
    expect(page.querySelector('pre code')?.textContent).toContain('<script>')
    expect(page.querySelector('script, img')).toBeNull()
    expect(html).not.toContain('base64,')
  })

  it('renders inline and display math, embeds offline fonts, skips code and prices', async () => {
    const formula = [
      '公式 $E=mc^2$。',
      '',
      '$$',
      '\\sqrt{x^2+y^2}',
      '$$',
      '',
      '$$\\int_0^1 x dx$$',
      '',
      '`$x$` 与 $2 and $3',
    ].join('\n')
    const { html, warnings } = await exportHtml(formula)
    expect(warnings).toEqual([])
    const page = parse(html)
    expect(page.querySelectorAll('.katex')).toHaveLength(3)
    expect(page.querySelectorAll('.katex-display')).toHaveLength(2)
    expect(page.querySelectorAll('math')).toHaveLength(3)
    expect(page.querySelectorAll('svg path').length).toBeGreaterThan(0)
    expect(page.body.textContent).toContain('$2 and $3')
    const css = page.querySelector('style')!.textContent!
    expect(page.querySelectorAll('style')).toHaveLength(1)
    expect(css).toContain('The MIT License')
    expect(css).toContain('SIL Open Font License')
    expect(css).toContain(fontLicense.replace(/\r\n/g, '\n'))
    expect(page.body.textContent).not.toContain('SIL Open Font License')
    expect(css).toMatch(/url\(data:font\/woff2;base64,/)
    expect(css).not.toMatch(/url\((?!data:)/)
  })

  it('preserves invalid TeX as text and disallows commands requiring trusted input', async () => {
    const { html, warnings } = await exportHtml(
      '$\\missingMacro{3}$ 与 $\\href{https://example.com}{link}$ 和 $\\htmlStyle{position:fixed}{x}$',
    )
    const page = parse(html)
    expect(warnings).toHaveLength(1)
    expect(page.querySelector('.math-error')?.textContent).toContain('missingMacro')
    expect(page.querySelector('a[href], [style*="position:fixed"]')).toBeNull()
  })

  it('distinguishes prices next to escaped dollars and real math', async () => {
    const page = parse((await exportHtml('$5 and $6, \\$no$, $a+b$, $x$2')).html)
    expect(page.querySelectorAll('.katex')).toHaveLength(1)
    expect(page.body.textContent).toContain('$5 and $6, $no$, ')
    expect(page.body.textContent).toContain('$x$2')
  })

  it('keeps unpaired marks literal and preserves long runs without a closing math delimiter', async () => {
    const prices = '$$123\n'.repeat(14000)
    const markdown = '前==**重点**==后 <u>忘记收尾\n\n' + prices
    const page = parse((await exportHtml(markdown, { theme: 'system', font: 'kai' })).html)
    expect(page.documentElement.dataset.theme).toBe('auto')
    expect(page.querySelector('article')?.dataset.font).toBe('kai')
    expect(page.querySelector('mark strong')?.textContent).toBe('重点')
    expect(page.querySelector('u')).toBeNull()
    expect(page.body.textContent).toContain('<u>忘记收尾')
    expect(page.body.textContent).toContain(prices.trim())
  })

  it('aligns image-only paragraphs separately from inline illustrations', async () => {
    const page = parse(
      (
        await exportHtml('![封面](a.png)\n\n行内 ![符号](a.png) 文字', {
          resolveImage: async () => png,
        })
      ).html,
    )
    expect(page.querySelectorAll('img')).toHaveLength(2)
    expect(page.querySelectorAll('p.figure img')).toHaveLength(1)
  })

  it('counts repeated embeds before allocating a multi-hundred-MiB string', async () => {
    const source = '![](local.png)\n\n'.repeat(1024)
    const resolveImage = vi.fn(async () => 'data:image/png;base64,' + 'A'.repeat(131072))
    await expect(exportHtml(source, { resolveImage })).rejects.toThrow('128 MiB')
    expect(resolveImage).toHaveBeenCalledTimes(1)
  })

  it('preflights each embedded raster once, with separate validation for local files', async () => {
    const resolveImage = vi.fn(async () => png)
    const validateDataImage = vi.fn(async (src: string) => src === png)
    const embedded = '![徽标](' + png + ')'
    const { html, warnings } = await exportHtml(embedded + embedded + '![插图](a.png)', {
      resolveImage,
      validateDataImage,
    })
    expect(resolveImage).toHaveBeenCalledExactlyOnceWith('a.png')
    expect(validateDataImage).toHaveBeenCalledExactlyOnceWith(png)
    expect(parse(html).querySelectorAll('img')).toHaveLength(3)
    expect(warnings).toEqual([])
  })

  it('omits invalid inline raster bytes, including rejected checks, without leaking their contents', async () => {
    const resolveImage = vi.fn(async () => png)
    const validateDataImage = vi.fn(async (src: string) => {
      if (src.includes('avif')) throw Error('Failed IPC')
      return false
    })
    const images = [
      '![照片](data:image/bmp;base64,Ym1w)',
      '![照片](data:image/bmp;base64,Ym1w)',
      '![图片](data:image/avif;base64,YXZpZg==)',
      '![截图](data:image/png;base64,incorrect!)',
    ]
    const { html, warnings } = await exportHtml(images.join(' '), { resolveImage, validateDataImage })
    expect(resolveImage).not.toHaveBeenCalled()
    expect(validateDataImage).toHaveBeenCalledTimes(2)
    const page = parse(html)
    expect(page.querySelectorAll('.missing')).toHaveLength(4)
    expect(page.querySelector('img')).toBeNull()
    expect(page.body.innerHTML).not.toMatch(/data:image|Failed IPC/)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('3 张内嵌图片')
  })

  it('honors cancellation during native preflight and skips subsequent images', async () => {
    const abort = new AbortController()
    const resolveImage = vi.fn(async () => png)
    const pending = exportHtml('![](' + png + ') ![](local.png)', {
      signal: abort.signal,
      validateDataImage: async () => {
        abort.abort()
        return false
      },
      resolveImage,
    })
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(resolveImage).not.toHaveBeenCalled()
  })

  it('embeds local images once per source without leaking paths, and reports unreadable images', async () => {
    const resolveImage = vi.fn(async (src: string) => {
      if (src.includes('missing')) throw Error('unreadable')
      if (src.includes('spoof')) return 'data:image/svg+xml,<svg/onload=alert(1)>'
      return png
    })
    const { html, warnings } = await exportHtml(
      '![青苔](<照片/a b.png> "图注") ![乙](照片/a%20b.png) ![丙](missing.png) ![丁](spoof.png)',
      { resolveImage },
    )
    const page = parse(html)
    expect(resolveImage).toHaveBeenCalledTimes(3)
    expect(page.querySelectorAll('img')).toHaveLength(2)
    expect(page.querySelector('img')?.src).toBe(png)
    expect(page.querySelector('img')?.alt).toBe('青苔')
    expect(page.querySelector('img')?.title).toBe('图注')
    expect(page.querySelectorAll('.missing')).toHaveLength(2)
    expect(html).not.toContain('a%20b.png')
    expect(warnings[0]).toContain('2 张')
  })

  it('never resolves remote paths or unsafe image schemes, including encoded UNC names', async () => {
    const resolveImage = vi.fn(async () => png)
    const { html, warnings } = await exportHtml(
      '![a](https://example.com/a.png) ![b](//example.com/b.png) ![c](%5C%5Chost/path.bmp) ![d](ftp://example.com) ![e](%68ttps%3A//example.com)',
      { resolveImage },
    )
    expect(resolveImage).not.toHaveBeenCalled()
    expect(parse(html).querySelectorAll('img')).toHaveLength(0)
    expect(warnings[0]).toContain('5 张')
  })

  it('renders hostile HTML as text, escapes metadata, links and alt text, and rejects local protocols', async () => {
    const attack = '"></title></style><script>alert(1)</script><img src=x onerror=alert(1)>'
    const { html } = await exportHtml(
      [
        '# ' + attack,
        '<u style="position:fixed">bad</u>',
        '[run](javascript:alert%281%29) [a](data:text/html,abc) [b](ms-settings:privacy) [c](file:///C:/secret) [d](../secret.txt)',
        '[site](https://example.org/?a=1&b=2) [mail](mailto:a@example.org)',
        '![a" onerror="bad](' + png + ')',
        '```"><img/onerror=promote()>',
        attack,
        '```',
      ].join('\n\n'),
      { title: attack, lang: attack },
    )
    const page = parse(html)
    expect(page.title).toBe(attack)
    expect(
      page.querySelector('script, iframe, [onerror], [onload], [style*="position:fixed"]'),
    ).toBeNull()
    expect(page.querySelector('img')?.src).toBe(png)
    expect(page.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain(
      "default-src 'none'",
    )
    for (const link of page.querySelectorAll('a[href]')) {
      expect(link.getAttribute('href')).toMatch(/^(?:https?:\/\/|mailto:|#)/)
    }
    expect(page.querySelector('a[href^="https://example.org"]')?.getAttribute('rel')).toBe(
      'noopener noreferrer',
    )
  })
})

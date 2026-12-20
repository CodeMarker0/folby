// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { exportHtml } from '../src/publish'
import { tableFormula } from '../src/table-math'

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWMwatryHwAEugJoIULKMgAAAABJRU5ErkJggg=='
const page = (html: string) => new DOMParser().parseFromString(html, 'text/html')

it('only recognises complete, self-contained double-dollar expressions in a cell', () => {
  for (const text of [
    '$$',
    '$$$$',
    '$$ $$',
    '$$$$$',
    '$$a',
    'a$$',
    '$$x$$ $$y$$',
    '\\$$x$$',
    '$$x\\$$',
    '$$`x`$$',
    '$$x\ny$$',
    '价格 $$USD$$',
    '$$5 and $6$$',
    '$$' + 'x'.repeat(32769) + '$$',
  ]) {
    expect(tableFormula(text), text.slice(0, 100)).toBeUndefined()
  }
  expect(tableFormula('$$  \\frac{a}{b}  $$')).toBe('\\frac{a}{b}')
  expect(tableFormula('$$\\text{\\$5}$$')).toBe('\\text{\\$5}')
})

it('HTML embeds permitted cell images and references, preserves accessibility and never resolves external URLs', async () => {
  const resolveImage = vi.fn(async () => png)
  const validateDataImage = vi.fn(async () => true)
  const sample = [
    '| 类型 | 图 |',
    '|---|---|',
    '| 直接 | ![直](<图 集/雪.png> "标题") |',
    '| 嵌入 | ![](' + png + ') |',
    '| 链接 | > [![图][ref]](https://example.org/page) |',
    '| 网络 | ![远程](https://cdn.example.org/p.png) |',
    '| 示例 | `![不取](example.png)` |',
    '',
    '[ref]: <图 集/雪.png>',
  ].join('\n')
  const { html, warnings } = await exportHtml(sample, { resolveImage, validateDataImage })
  const doc = page(html)
  expect(resolveImage).toHaveBeenCalledTimes(1)
  expect(validateDataImage).toHaveBeenCalledWith(png)
  expect(warnings).toHaveLength(1)
  expect(doc.querySelectorAll('table img')).toHaveLength(3)
  expect(doc.querySelectorAll('img[src^="data:image/png"]')).toHaveLength(3)
  expect(doc.querySelector('img[alt="直"]')?.getAttribute('title')).toBe('标题')
  expect(doc.querySelector('td blockquote a img')?.getAttribute('alt')).toBe('图')
  expect(doc.querySelector('td .missing')?.textContent).toContain('远程')
  expect(doc.querySelector('td code')?.textContent).toBe('![不取](example.png)')
  expect(doc.querySelector('img[src^="http"],script,iframe')).toBeNull()
})

it('a display-only table activates KaTeX and retains escaped pipes, quotes and literal amounts', async () => {
  const sample = [
    '| $$x^2$$ | 金额 |',
    '|---|---|',
    '| > $$ \\frac{a}{b} $$ | $5 and $6 |',
    '| $$\\|a\\|$$ | 代码 `$$z$$` |',
    '| $$ | 原样 $$x$$ |',
  ].join('\n')
  const { html, warnings } = await exportHtml(sample)
  const doc = page(html)
  expect(warnings).toEqual([])
  expect(doc.querySelectorAll('table .katex-display math')).toHaveLength(3)
  expect(doc.querySelector('th math msup')?.textContent).toBe('x2')
  expect(doc.querySelector('blockquote math mfrac')?.textContent).toBe('ab')
  expect(doc.querySelector('tbody tr:nth-child(2) .katex-html')?.textContent).toContain('∣a∣')
  expect(doc.querySelector('blockquote .katex-display')).toBeTruthy()
  expect(doc.querySelector('td code')?.textContent).toBe('$$z$$')
  expect(doc.querySelector('table')?.textContent).toContain('$5 and $6')
  expect(doc.querySelector('table')?.textContent).toContain('原样 $$x$$')
})

it('invalid formulas and rejected image data degrade to inert text without requesting an asset', async () => {
  const resolveImage = vi.fn(async () => png)
  const { html, warnings } = await exportHtml(
    '| 公式 | 图片 |\n|---|---|\n| $$\\badUnknownCommand$$ | ![坏图](' + png + ') |',
    {
      resolveImage,
      validateDataImage: async () => false,
    },
  )
  const doc = page(html)
  expect(resolveImage).not.toHaveBeenCalled()
  expect(warnings).toHaveLength(2)
  expect(doc.querySelector('td .math-error')?.textContent).toBe('\\badUnknownCommand')
  expect(doc.querySelector('td .missing')?.textContent).toContain('坏图')
  expect(doc.querySelector('img,script,iframe')).toBeNull()
})

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DiagramError, renderDiagram } from '../src/diagrams'
import { checkSource } from '../src/diagrams/limits'
import { setLocale } from '../src/i18n'
import { exportHtml } from '../src/publish'
import { prepareDiagrams } from '../src/publish/diagrams'
import { parse } from '../src/publish/parser'

// Mock only worker transport. Exercise the production SVG sanitizer, limits,
// Markdown parser, inert DOM pass and data URI serialization together.
vi.mock('../src/diagrams', async (original) => ({
  ...(await original<typeof import('../src/diagrams')>()),
  renderDiagram: vi.fn(),
}))

const draw = vi.mocked(renderDiagram)
const chart = (extra: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 120">${extra}</svg>`
const valid = chart(
  '<rect x="0" width="20" height="18" fill="#fff"/><text x="20" y="50">起点 &amp; 終点</text>',
)
const fence = (source: string, language = 'mermaid') => ['~~~' + language, source, '~~~', ''].join('\n')
const read = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const flow = 'flowchart LR\n  A --> B'

afterEach(() => {
  draw.mockReset()
  vi.useRealTimers()
  setLocale('zh-CN')
})

describe('offline Mermaid export', () => {
  it('reports each active export phase and counts unique raster sources', async () => {
    draw.mockResolvedValue(valid)
    const progress = vi.fn()
    const source = '![a](a.png) ![b](b.png) ![a](a.png)\n\n' + fence(flow).repeat(3)
    await exportHtml(source, { onProgress: progress })
    for (const [phase, total] of [
      ['images', 2],
      ['diagrams', 3],
      ['render', parse(source).tokens.length],
    ] as const) {
      expect(progress).toHaveBeenCalledWith(phase, 0, total)
      expect(progress).toHaveBeenCalledWith(phase, total, total)
    }
    expect(progress.mock.calls.at(-1)?.[0]).toBe('render')
  })

  it('recognizes unavailable workers once and keeps all original fenced examples', async () => {
    setLocale('ja')
    draw.mockRejectedValue(new DiagramError('unavailable'))
    const { html, warnings } = await exportHtml(fence(flow) + fence(flow + '1') + fence(flow + '2'))
    expect(draw).toHaveBeenCalledTimes(1)
    expect(read(html).querySelectorAll('pre code')).toHaveLength(3)
    expect(warnings.join()).toContain('3 件')
  })

  it('releases the queue when the document rendering deadline elapses', async () => {
    vi.useFakeTimers()
    draw.mockImplementationOnce(
      (_, options) =>
        new Promise((_, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('timeout')))
        }),
    )
    const pending = exportHtml(fence(flow) + fence(flow + '2'))
    await vi.advanceTimersByTimeAsync(30001)
    const { html, warnings } = await pending
    expect(read(html).querySelectorAll('pre code')).toHaveLength(2)
    expect(warnings.join()).toContain('2 张')
    expect(draw).toHaveBeenCalledTimes(1)
  })

  it('preserves optional accessible titles as plain text and does not embed user-supplied SVG', async () => {
    draw.mockResolvedValue(valid)
    const label = 'A "title" <b>文稿</b>'
    const svgUri = 'data:image/svg+xml;base64,' + Buffer.from(valid).toString('base64')
    const { html } = await exportHtml(
      fence('flowchart LR\naccTitle: ' + label + '\nA-->B') + '\n![untrusted](' + svgUri + ')',
    )
    const doc = read(html)
    expect(doc.querySelectorAll('img')).toHaveLength(1)
    expect(doc.querySelector('img')?.alt).toBe(label)
    expect(doc.querySelector('b')).toBeNull()
  })
  it('embeds a UTF-8 data image, reuses duplicate renders and never exposes SVG markup', async () => {
    setLocale('ja')
    draw.mockResolvedValue(valid)
    const input = fence(flow) + fence(flow, 'MMD') + fence('only code', 'text')
    const { html, warnings } = await exportHtml(input, { theme: 'dark' })
    expect(draw).toHaveBeenCalledTimes(1)
    expect(draw).toHaveBeenCalledWith(flow, expect.objectContaining({ theme: 'dark' }))
    const doc = read(html)
    const images = Array.from(doc.querySelectorAll<HTMLImageElement>('figure.diagram img'))
    expect(images).toHaveLength(2)
    expect(images[0].alt).toBe('Mermaid 図')
    expect(images[0].src).toBe(images[1].src)
    expect(images[0].src).toMatch(/^data:image\/svg\+xml;base64,/)
    const svg = Buffer.from(images[0].src.split(',')[1], 'base64').toString('utf8')
    expect(svg).toContain('起点 &amp; 終点')
    expect(svg).toContain('viewBox="0 0 260 120"')
    expect(doc.querySelector('script,svg,object,iframe')).toBeNull()
    expect(doc.querySelectorAll('pre')).toHaveLength(1)
    expect(warnings).toEqual([])
  })

  it('rejects execution, external resources, active links and oversized geometry, then prints the original code', async () => {
    const invalid = [
      chart('<script>doSomething()</script>'),
      chart('<image href="https://example.com/tracking.png"/>'),
      chart('<foreignObject><div>bad</div></foreignObject>'),
      chart('<text onclick="bad()">x</text>'),
      chart('<path style="stroke:url(//example.com/a.svg)"/>'),
      chart('<use href="#loop"/>'),
      chart('<style>@import "remote.css"</style>'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 999999 40000"/>',
      '<!DOCTYPE svg>' + valid,
      chart('<text>' + 'x'.repeat(800000) + '</text>'),
    ]
    setLocale('en')
    for (const svg of invalid) draw.mockResolvedValueOnce(svg)
    const sources = invalid.map((_, index) => flow + index + '\n%% <script>escaped</script>')
    const { html, warnings } = await exportHtml(sources.map((source) => fence(source)).join('\n'))
    const doc = read(html)
    expect(doc.querySelector('img,script,svg,object,iframe')).toBeNull()
    expect(Array.from(doc.querySelectorAll('pre code'), (e) => e.textContent)).toEqual(
      sources.map((s) => s + '\n'),
    )
    expect(warnings.join(' ')).toContain('Mermaid')
    expect(warnings.join(' ')).not.toContain('bad()')
    expect(warnings.join(' ')).not.toContain('example.com')
    expect(html).not.toContain('data:image/svg+xml')
  })

  it('reports over-limit sources separately and does not abort unrelated diagrams', async () => {
    draw.mockImplementation(async (source) => {
      checkSource(source)
      return valid
    })
    const long = flow + '\n' + 'x'.repeat(12001)
    const { html, warnings } = await exportHtml(fence(long) + fence('unsupported') + fence(flow))
    const doc = read(html)
    expect(doc.querySelectorAll('figure.diagram')).toHaveLength(1)
    expect(doc.querySelectorAll('pre')).toHaveLength(2)
    expect(warnings).toHaveLength(2)
    expect(warnings.join()).toContain('超出导出限制')
  })

  it('applies the document byte limit per occurrence even when the render is cached', async () => {
    draw.mockResolvedValue(valid)
    const items = parse(fence(flow) + fence(flow)).diagrams
    const first = await prepareDiagrams([items[0]], { availableBytes: 10000, theme: 'light' }, [])
    const bytes = first.get(items[0])!.uri.length
    draw.mockClear()
    const warnings: string[] = []
    const result = await prepareDiagrams(items, { availableBytes: bytes, theme: 'light' }, warnings)
    expect(result.size).toBe(1)
    expect(draw).toHaveBeenCalledTimes(1)
    expect(warnings[0]).toContain('1 张')
  })

  it('limits distinct layout requests and repeated image insertions without losing source', async () => {
    draw.mockResolvedValue(valid)
    const many = Array.from({ length: 49 }, (_, i) => fence(flow + i)).join('')
    const unique = await exportHtml(many)
    expect(draw).toHaveBeenCalledTimes(48)
    expect(read(unique.html).querySelector('pre code')?.textContent).toContain('B48')
    expect(unique.warnings).toHaveLength(1)
    draw.mockClear()
    const repeated = await exportHtml(fence(flow).repeat(257))
    const doc = read(repeated.html)
    expect(draw).toHaveBeenCalledTimes(1)
    expect(doc.querySelectorAll('.diagram')).toHaveLength(256)
    expect(doc.querySelector('pre code')?.textContent).toBe(flow + '\n')
  })

  it('does not convert a cancelled export into a partially saved article', async () => {
    const abort = new AbortController()
    draw.mockImplementationOnce(async (_, opts) => {
      abort.abort()
      expect(opts?.signal?.aborted).toBe(true)
      throw new Error('cancelled')
    })
    await expect(exportHtml(fence(flow), { signal: abort.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(draw).toHaveBeenCalledOnce()
    await expect(exportHtml(fence(flow), { signal: abort.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(draw).toHaveBeenCalledOnce()
  })
})

// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { exportHtml } from '../src/publish'
import { prepareSystemPrint, titleForPrint } from '../src/publish/pdf'

async function article(markdown: string) {
  const { html } = await exportHtml(markdown, { theme: 'light', toc: false })
  return new DOMParser().parseFromString(html, 'text/html')
}

describe('PDF names and paper', () => {
  it('prefers a top-level article title over metadata, quotes and a preceding secondary heading', async () => {
    const doc = await article(
      '\uFEFF---\r\ntitle: hidden\r\n---\r\n\r\n> # Quoted title\r\n\r\n## Notes\r\n\r\n# **湖上** [清晨](#near) / 第一篇\r\n\r\n正文',
    )
    expect(titleForPrint(doc, 'Morning Lake.md')).toBe('湖上 清晨 第一篇')
  })
  it('uses the first meaningful heading or the filename without disclosing its directory', async () => {
    expect(titleForPrint(await article('## 旅の記録\n\n本文'), 'notes.md')).toBe('旅の記録')
    expect(
      titleForPrint(await article('# \n\n~~~md\n# Example\n~~~'), 'D:\\私人\\草稿.v2.markdown'),
    ).toBe('草稿.v2')
    expect(titleForPrint(await article('# .. / \\ |'), 'untitled.MD')).toBe('untitled')
    expect(titleForPrint(await article('正文'), '...')).toBe('未命名文档')
  })
  it('bounds long titles without cutting through an astral character', async () => {
    const title = titleForPrint(await article('# ' + '𠮷'.repeat(200)))
    expect(title).toBe('𠮷'.repeat(60))
  })
  it.each([
    ['NUL', '_NUL'],
    ['com3.job', '_com3.job'],
    ['LPT¹', '_LPT¹'],
    ['normal.pdf', 'normal'],
    ['19:20 “早出发”', '19 20 “早出发”'],
    ['part\u202Eevil?', 'partevil'],
  ])('sanitizes %s for the native picker', async (text, expected) => {
    const doc = document.implementation.createHTMLDocument()
    const article = doc.createElement('article')
    const heading = doc.createElement('h1')
    heading.textContent = text
    article.append(heading)
    doc.body.append(article)
    expect(titleForPrint(doc)).toBe(expected)
  })
  it('adds the margin override only to the system print document', async () => {
    const doc = await article('# 正文')
    expect(doc.querySelector('style')?.textContent).not.toContain('box-decoration-break:clone')
    prepareSystemPrint(doc)
    expect(doc.head.lastElementChild?.textContent).toMatch(/@page\s*{\s*margin:\s*0/)
    expect(doc.head.lastElementChild?.textContent).toContain('box-decoration-break:clone')
  })
})

import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { expect, test } from 'vitest'
import { changelog } from '../changelog'
import { repository } from '../release'
import { languages, localizedFile } from '../lang'

const read = (file: string) => readFileSync(file, 'utf8')

test('each language ships short, single-play GIFs for both themes, tables and source mode', async () => {
  for (const lang of Object.keys(languages)) {
    for (const mode of ['light', 'dark', 'table', 'source']) {
      const path = 'web/static/demo-' + lang + '-' + mode + '.gif'
      const buffer = readFileSync(path)
      const meta = await sharp(buffer).metadata()
      expect(meta.format, path).toBe('gif')
      expect(meta.pages, path).toBeGreaterThan(2)
      expect(meta.loop, path).toBe(1)
      expect(
        meta.delay!.reduce((a, b) => a + b, 0),
        path,
      ).toBeLessThan(5000)
      expect(buffer.byteLength, path).toBeLessThan(350 * 1024)
    }
  }
})

test('the website links to a complete set of localized documents and static screenshots', () => {
  for (const language of Object.keys(languages) as (keyof typeof languages)[]) {
    for (const name of ['PRIVACY', 'CHANGELOG'] as const)
      expect(read(localizedFile(name, language))).toContain('# Folby')
    for (const name of ['source', 'focus', 'diagram', 'revisions', 'table', 'preflight', 'bundle']) {
      const path = 'web/static/preview-' + language + '-' + name + '.webp'
      expect(readFileSync(path).subarray(8, 12).toString(), path).toBe('WEBP')
    }
  }
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const screenshot = read(file).match(/!\[.*?\]\(([^)]+)\)/)![1]
    expect(readFileSync(screenshot).byteLength).toBeGreaterThan(0)
  }
})

test('every translation covers the same release history, with English in the static page', () => {
  const output = changelog(read)
  const headings = read('CHANGELOG.md').match(/^## /gm)!
  expect(headings.length).toBeGreaterThanOrEqual(19)
  expect(output.match(/<h2>/g)).toHaveLength(headings.length * 3)
  expect(output.split('<template')[0]).toContain('Closing the last tab')
  expect(output.split('<template')[0]).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/)
  expect(output).toContain('<template lang="zh-CN">')
  expect(output).toContain('<template lang="ja">')
  expect(output).toContain(repository + '/blob/master/docs/TESTING.md')
  expect(output).toContain('&lt;a id=')
})

test.each([
  '',
  '## 2.0.0 · 2025-06-11\n\n',
  '## 1.0.0 · 2025-06-11\n\nNotes',
  '## 2.0.0 · 2025-06-10\n\nNotes',
  '## 2.0.0 · 2025-06-11\n\nNotes\n\n## 2.0.0 · 2025-06-11\n\nDuplicate',
])('a missing or mismatched localized section fails the build (%s)', (bad) => {
  expect(() =>
    changelog((file) => (file === 'CHANGELOG.ja.md' ? bad : '## 2.0.0 · 2025-06-11\n\nNotes')),
  ).toThrow(/CHANGELOG.ja.md/)
})

test('raw HTML cannot escape a translation template', () => {
  const output = changelog(
    () => '## 1.0.0\n\n</template><script>alert(1)</script>\n\n[unsafe](javascript:alert(1))',
  )
  expect(output).not.toContain('<script')
  expect(output).not.toContain('href="javascript:')
  expect(output.match(/<\/template>/g)).toHaveLength(2)
})

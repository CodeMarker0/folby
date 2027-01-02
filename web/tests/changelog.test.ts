import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { expect, test } from 'vitest'
import { changelog } from '../changelog'
import { repository } from '../release'
import { languages, localizedFile } from '../lang'
import { copy } from '../site/content'

const read = (file: string) => readFileSync(file, 'utf8')

test('every demo loops natively with a localized still and a bounded download', async () => {
  const modes = ['table', 'preflight', 'bundle', ...Object.keys(copy.en.stories)]
  expect(new Set(modes).size).toBe(13)
  for (const lang of Object.keys(languages) as (keyof typeof languages)[]) {
    expect(Object.keys(copy[lang].stories)).toEqual(Object.keys(copy.en.stories))
    let total = 0
    for (const mode of ['light', 'dark', ...modes]) {
      const path = 'web/static/demo-' + lang + '-' + mode + '.gif'
      const buffer = readFileSync(path)
      const meta = await sharp(buffer).metadata()
      expect(meta.format, path).toBe('gif')
      expect(meta.pages, path).toBeGreaterThan(2)
      expect(meta.loop, path).toBe(0)
      expect(
        meta.delay!.reduce((a, b) => a + b, 0),
        path,
      ).toBeLessThan(6500)
      expect(buffer.byteLength, path).toBeLessThan(350 * 1024)
      total += buffer.byteLength
      const cover = mode === 'light' || mode === 'dark' ? 'editor' : 'preview'
      const still = await sharp(`web/static/${cover}-${lang}-${mode}.webp`).metadata()
      expect(still.format).toBe('webp')
      expect(still.width / still.height).toBeCloseTo(meta.width / meta.height, 2)
    }
    expect(total).toBeLessThan(3 * 1024 * 1024)
  }
})

test('the website links to localized documents and README screenshots', () => {
  for (const language of Object.keys(languages) as (keyof typeof languages)[]) {
    for (const name of ['PRIVACY', 'CHANGELOG'] as const)
      expect(read(localizedFile(name, language))).toContain('# Folby')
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

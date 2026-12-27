import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { changelog } from '../changelog'
import { repository } from '../release'

const read = (file: string) => readFileSync(file, 'utf8')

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

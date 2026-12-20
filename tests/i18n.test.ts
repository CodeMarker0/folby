import { afterEach, describe, expect, test } from 'vitest'
import { getLocale, languageFor, messages, setLocale, t, type Locale } from '../src/i18n'
import { translateNativeError } from '../src/locales/native'
import { asSettings } from '../src/document'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

afterEach(() => setLocale('zh-CN'))
describe('interface language', () => {
  test('matches language preferences in order, including regional variants', () => {
    expect(languageFor(['fr-CA', 'ja-JP', 'en-US'])).toBe('ja')
    expect(languageFor(['en_GB'])).toBe('en')
    expect(languageFor(['zh-Hans-CN'])).toBe('zh-CN')
    expect(languageFor([])).toBe('en')
    expect(languageFor(['de-DE'])).toBe('en')
    expect(asSettings({ language: 'x-preview' }).language).toBe('system')
    expect(asSettings({ language: 'ja' }).language).toBe('ja')
    setLocale('en')
    setLocale('bad' as Locale)
    expect(getLocale()).toBe('en')
  })
  test('keeps filenames intact when translating nested errors and save conflicts', () => {
    setLocale('en')
    expect(translateNativeError('CONFLICT', t)).toBe('CONFLICT')
    const reason = translateNativeError('无法解析草稿文件，已保留原件 C:/临时/保存.md', t)
    expect(reason).toContain('C:/临时/保存.md')
    expect(reason).not.toContain('已保留原件')
  })
  test('does not interpret user data as markup or substitution syntax', () => {
    const name = '{name} $1 <img> 中文'
    for (const locale of ['zh-CN', 'en', 'ja'] as const) {
      setLocale(locale)
      expect(t('是否保存对「{name}」的更改？', { name })).toContain(name)
      expect(t('toString')).toBe('toString')
      expect(t('__proto__')).toBe('__proto__')
    }
  })
  test('English counters use singular forms independently without reprocessing filenames', () => {
    const matches = '已扫描 {files} 个磁盘文件，找到 {matches} 处匹配'
    const zip = '将当前正文与 {n} 张可读取的本地图片装入 ZIP，只改副本中的图片路径。请确认下面的图片都可以分享。'
    setLocale('en')
    expect(t(matches, { files: 1, matches: 0 })).toBe('1 file scanned · 0 matches')
    expect(t(matches, { files: 2, matches: 1 })).toBe('2 files scanned · 1 match')
    expect(t(zip, { n: 1 })).toContain('1 local image.')
    expect(t(zip, { n: 8 })).toContain('8 local images.')
    expect(t('{count} 字  ·  {minutes} 分钟', { count: '1', minutes: 1 })).toBe('1 word  ·  1 min')
    expect(t('{size} 字节', { size: '{size|x|y}' })).toBe('{size|x|y} bytes')
    setLocale('ja')
    expect(t(zip, { n: 1 })).toContain('画像 1 枚')
    setLocale('zh-CN')
    expect(t(matches, { files: 1, matches: 1 })).toBe('已扫描 1 个磁盘文件，找到 1 处匹配')
  })
  test('English plural references are declared counters and render for zero, one and many', () => {
    setLocale('en')
    for (const [key, [en]] of Object.entries(messages)) {
      if (!en.includes('|')) continue
      const params = Array.from(key.matchAll(/\{(\w+)\}/g), (m) => m[1])
      for (const count of [0, 1, 5]) {
        const text = t(key, Object.fromEntries(params.map((name) => [name, count])))
        expect(text, key).not.toMatch(/\{[^}]*\|/)
      }
    }
  })
  test('every message keeps the same format arguments in both translations', () => {
    const args = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    expect(Object.keys(messages).length).toBeGreaterThan(365)
    for (const [k, values] of Object.entries(messages)) {
      expect(values, k).toHaveLength(2)
      for (const value of values) {
        expect(value.trim(), k).toBeTruthy()
        expect(args(value), k).toEqual(args(k))
      }
    }
  })
  test('shell, markup and dialog labels have both translations', () => {
    const missing = new Set<string>()
    for (const path of [
      'index.html',
      ...readdirSync('src')
        .filter((f) => f.endsWith('.ts') && f !== 'i18n.ts')
        .map((f) => 'src/' + f),
    ]) {
      const src = readFileSync(resolve(path), 'utf8')
      for (const m of src.matchAll(
        /'((?:[^'\n\\]|\\.)*[\u4e00-\u9fff](?:[^'\n\\]|\\.)*)'|data-label="([^"]+)"/g,
      )) {
        const key = (m[1] || m[2]).replace(/\\n/g, '\n')
        if (!messages[key]) missing.add(path + ' ' + key)
      }
    }
    expect([...missing]).toEqual([])
  })
})

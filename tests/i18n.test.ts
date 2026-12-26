import { afterEach, describe, expect, test } from 'vitest'
import { getLocale, languageFor, locales, messages, setLocale, t, type Locale } from '../src/i18n'
import { translateNativeError } from '../src/locales/native'
import { asSettings } from '../src/document'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import metadata from '../src-tauri/languages.json'
import native from '../src-tauri/native-labels.json'

afterEach(async () => {
  await setLocale('zh-CN')
})
describe('interface language', () => {
  test('matches language preferences in order, including regional variants', () => {
    expect(languageFor(['fr-CA', 'ja-JP', 'en-US'])).toBe('fr')
    expect(languageFor(['xx-YY', 'es-MX', 'ja'])).toBe('es')
    expect(languageFor(['PT_pt'])).toBe('pt-BR')
    expect(languageFor(['zh-Hant-CN'])).toBe('zh-TW')
    expect(languageFor(['zh-Hans-HK'])).toBe('zh-CN')
    for (const tag of ['zh-HK', 'zh_TW', 'zh-MO', 'zh-Hant', 'ZH-hant-tw'])
      expect(languageFor([tag])).toBe('zh-TW')
    expect(languageFor(['en_GB'])).toBe('en')
    expect(languageFor(['zh-Hans-CN'])).toBe('zh-CN')
    expect(languageFor([])).toBe('en')
    expect(languageFor(['de-DE'])).toBe('de')
    expect(languageFor(['xx-YY'])).toBe('en')
    for (const language of locales) expect(asSettings({ language }).language).toBe(language)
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
  test('does not interpret user data as markup or substitution syntax', async () => {
    const name = '{name} $1 <img> 中文'
    for (const locale of locales) {
      await setLocale(locale)
      expect(t('是否保存对「{name}」的更改？', { name })).toContain(name)
      expect(t('toString')).toBe('toString')
      expect(t('__proto__')).toBe('__proto__')
    }
  })
  test('English counters use singular forms independently without reprocessing filenames', () => {
    const matches = '已扫描 {files} 个磁盘文件，找到 {matches} 处匹配'
    const zip =
      '将当前正文与 {n} 张可读取的本地图片装入 ZIP，只改副本中的图片路径。请确认下面的图片都可以分享。'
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
  test('each interface message has one owner', () => {
    const bundles = import.meta.glob<typeof messages>('../src/locales/*.ts', {
      eager: true,
      import: 'messages',
    })
    const keys = Object.values(bundles).flatMap(Object.keys)
    expect(keys.sort()).toEqual(Object.keys(messages).sort())
  })
  test('every message keeps the same format arguments in both translations', () => {
    const args = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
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
describe('additional language packs', () => {
  const keys = [...new Set([...Object.keys(messages), ...Object.keys(native)])].sort()
  const args = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
  for (const tag of Object.keys(metadata) as (keyof typeof metadata)[]) {
    test(tag + ' has a complete, usable dictionary and notebook', async () => {
      const data = readFileSync('src-tauri/locales/' + tag + '.json', 'utf8')
      const items: Record<string, string> = JSON.parse(data)
      expect(Object.keys(items).sort()).toEqual(keys)
      expect(await setLocale(tag)).toBe(true)
      expect(getLocale()).toBe(tag)
      for (const [key, value] of Object.entries(items)) {
        expect(value.trim(), key).not.toBe('')
        expect(value, key).not.toContain('\uFFFD')
        expect(args(value), key).toEqual(args(key))
        expect(value.match(/\$/g)?.length, key).toBe(key.match(/\$/g)?.length)
        expect(t(key), key).toBe(value)
        for (const [, name, variants] of value.matchAll(/\{(\w+)\|([^{}]+)\}/g)) {
          expect(args(key), key).toContain('{' + name + '}')
          expect(variants.split('|').length, key).toBe(tag === 'ru' ? 4 : 2)
          expect(
            variants.split('|').every((v) => v.trim()),
            key,
          ).toBe(true)
        }
        if (value.includes('{')) {
          for (const n of [0, 1, 2, 5, 11, 21, 22, 27, 1001]) {
            const params = Object.fromEntries(args(key).map((k) => [k.slice(1, -1), n]))
            expect(t(key, params), key).not.toMatch(/[{}]/)
          }
        }
      }
      const path = 'C:/資料/Test {name} $1.md'
      expect(translateNativeError('无法解析草稿文件，已保留原件 ' + path, t)).toBe(
        items['无法解析草稿文件，已保留原件 '] + path,
      )
      expect(
        translateNativeError('文件操作失败，磁盘空间不足，请释放空间后重试或另存到其他磁盘', t),
      ).toBe(items['文件操作失败，'] + items['磁盘空间不足，请释放空间后重试或另存到其他磁盘'])
      const folder = 'src-tauri/notebooks/' + tag + '/'
      const main = t('湖上清晨.md')
      const guide = t('写作指南.md')
      expect(readdirSync(folder).sort()).toEqual([main, guide].sort())
      expect(readFileSync(folder + main, 'utf8')).toContain('](assets/lake.webp)')
      expect(readFileSync(folder + guide, 'utf8')).toContain('mermaid')
    })
  }
  test('Windows setup and uninstall prompts cover each configured language', () => {
    const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
    const languages: string[] = config.bundle.windows.nsis.languages
    expect(languages).toHaveLength(locales.length)
    const source = readFileSync('src-tauri/nsis/translations.nsh', 'utf8')
    const entries = [...source.matchAll(/^LangString ([\w.]+) \$\{LANG_([A-Z]+)\} "(.+)"$/gm)]
    const keys = entries
      .filter(([, , code]) => code === 'ENGLISH')
      .map(([, key]) => key)
      .sort()
    expect(keys).toContain('FolbyArmRequired')
    expect(new Set(keys).size).toBe(keys.length)
    expect(entries.length).toBe(languages.length * keys.length)
    for (const language of languages) {
      const prompts = entries.filter(([, , code]) => code === language.toUpperCase())
      expect(prompts.map(([, name]) => name).sort(), language).toEqual(keys)
      for (const [, name, , text] of prompts) {
        const english = entries.find(([, key, code]) => name === key && code === 'ENGLISH')
        expect(english, name).toBeDefined()
        const variables = (s: string) => s.match(/\$\{[A-Z]+\}/g) ?? []
        expect(variables(text), language + ' ' + name).toEqual(variables(english![3]))
        expect(text).not.toContain('�')
      }
    }
  })
  test('newer choices win even when an older pack loads asynchronously', async () => {
    const loading = setLocale('ru')
    await setLocale('en')
    expect(await loading).toBe(false)
    expect(getLocale()).toBe('en')
  })
  test('Russian inflection respects formatted counts and independent counters', async () => {
    await setLocale('ru')
    for (const [n, word] of [
      [1, 'слово'],
      [2, 'слова'],
      [5, 'слов'],
      [11, 'слов'],
      [21, 'слово'],
      ['1\u00a0002', 'слова'],
    ] as const) {
      expect(t('{count} 字  ·  {minutes} 分钟', { count: n, minutes: 1 })).toContain(
        n + ' ' + word + ' ',
      )
    }
  })
})

import 'fake-indexeddb/auto'
import { test, expect, afterEach, beforeEach } from 'vitest'
import { Notebook, parseMarkdown, serializeMarkdown, validName, type Sample } from '../play/storage'
import { raster, asset, importFiles } from '../play/files'
import { samples } from '../play/words'
import { preferred } from '../lang'

let db: Notebook
const path = 'Folby/Note.md'
const note: Sample = { name: 'Note.md', text: 'first', bom: false, eol: 'LF' }
const create = async () => {
  await db.import([note])
  return db.read(path)
}
beforeEach(() => {
  db = new Notebook(crypto.randomUUID())
})
afterEach(() => db.close())
test('seeding is idempotent and drafts survive browser sessions', async () => {
  await Promise.all([
    db.seed(samples('en'), { theme: 'dark' }),
    db.seed(samples('ja'), { theme: 'light' }),
  ])
  expect(await db.entries()).toHaveLength(2)
  await db.draft({ path: null, id: 'untitled', text: '一行 👋', bom: true, eol: 'CR', version: null })
  await db.close()
  expect(await db.seed([], {})).toMatchObject({ theme: 'dark' })
  expect((await db.drafts())[0].text).toBe('一行 👋')
  await db.discard('untitled')
  expect(await db.drafts()).toHaveLength(0)
})
test('a concurrent save cannot silently win, even across connections', async () => {
  const name = crypto.randomUUID()
  const one = new Notebook(name),
    two = new Notebook(name)
  try {
    await one.import([note])
    const before = await one.read(path)
    const result = await Promise.allSettled([
      one.save({ ...before, force: false, text: 'A' }),
      two.save({ ...before, force: false, text: 'B' }),
    ])
    expect(result.filter((e) => e.status === 'rejected')).toEqual([
      { status: 'rejected', reason: 'CONFLICT' },
    ])
    expect(await one.history(path)).toHaveLength(1)
    await expect(one.save({ ...before, version: null, force: true })).rejects.toMatchObject({
      code: 'exists',
    })
  } finally {
    await one.close()
    await two.close()
  }
})
test('history is bounded and follows a rename with the draft and recents', async () => {
  const original = await create()
  let version = original.version
  for (let n = 0; n < 45; n++) {
    const update = await db.save({ ...original, version, text: String(n), force: false })
    version = update.version
  }
  await db.draft({ ...original, id: 'draft' })
  await db.change(path, { name: 'Revised' })
  const renamed = 'Folby/Revised.md'
  expect((await db.recent())[0].path).toBe(renamed)
  expect((await db.drafts())[0].path).toBe(renamed)
  const history = await db.history(renamed)
  expect(history).toHaveLength(40)
  expect(await db.snapshot(renamed, history[0].id)).toBe('43')
  await expect(db.change(renamed, { removeVersion: version })).rejects.toMatchObject({ code: 'blocked' })
  await db.discard('draft')
  await db.change(renamed, { removeVersion: version })
  expect(await db.history(renamed)).toHaveLength(0)
  expect(await db.entries()).toHaveLength(0)
  expect(await db.recent()).toHaveLength(0)
})
test('imports never overwrite and fail atomically on invalid paths', async () => {
  expect(await db.import([note, note])).toEqual([path, 'Folby/Note (2).md'])
  await expect(db.import([note, { ...note, name: '../escape.md' }])).rejects.toMatchObject({
    code: 'invalid',
  })
  expect(await db.entries()).toHaveLength(2)
  await expect(db.change(path, { name: 'Note (2)' })).rejects.toMatchObject({ code: 'exists' })
  expect((await db.read(path)).text).toBe('first')
})
test('folder search reports line offsets and enforces its result cap', async () => {
  await db.import([{ ...note, text: 'a\nMatch\nmatch\n' + 'x'.repeat(223) }])
  const hits = await db.search('match', false)
  expect(hits.matches.map((hit) => [hit.line, hit.from])).toEqual([
    [2, 2],
    [3, 8],
  ])
  expect((await db.search('match', true)).matches).toHaveLength(1)
  expect(await db.search('x', true)).toMatchObject({ truncated: true })
})
test.each(['\r', '\r\n', '\n'])('round trips BOM and %j newlines', (eol) => {
  const input = '\ufeff# Hello' + eol + '再见' + eol
  expect(serializeMarkdown(parseMarkdown(new TextEncoder().encode(input)))).toBe(input)
})
test('rejects binary and unsupported input', async () => {
  expect(() => parseMarkdown(Uint8Array.of(255, 254, 255))).toThrow()
  expect(() => parseMarkdown(Uint8Array.of(0))).toThrow()
  expect(() => validName('a/b')).toThrow()
  await expect(importFiles(db, [new File(['test'], 'a.exe')])).rejects.toMatchObject({ code: 'invalid' })
})
test('images stay in their own store and scripts cannot masquerade as raster data', async () => {
  expect(() => raster('data:image/svg+xml;base64,PHN2Zz4=')).toThrow()
  expect(() => raster('data:image/png;base64,PHN2Zz4=')).toThrow()
  expect(raster('data:application/octet-stream;base64,UklGRlSgBgBXRUJQ').blob.type).toBe('image/webp')
  expect(() => raster('data:application/octet-stream;base64,PHN2Zz4=')).toThrow()
  expect(await asset(db, 'https://example.org/spy.png')).toBeUndefined()
  const item = raster(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lwn9WQAAAABJRU5ErkJggg==',
  )
  await db.saveImage(item.src, item.blob)
  await db.close()
  expect((await asset(db, item.src))?.size).toBe(item.blob.size)
})
test('site choice follows the browser unless explicitly overridden', () => {
  expect(preferred(['de', 'zh-TW'])).toBe('zh')
  expect(preferred(['ja-JP'], 'en')).toBe('en')
  expect(preferred(['fr', 'it'], 'constructor')).toBe('en')
})

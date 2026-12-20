// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { binaryWriteThreshold, decodeFile, encodeWrite } from '../src/buffers'
import { call, callRaw } from '../src/host'
import { Session, dirty } from '../src/session'
import { confirmChoice, report } from '../src/ui'

vi.mock('../src/host', () => ({ desktop: true, call: vi.fn(), callRaw: vi.fn() }))
vi.mock('../src/ui', () => ({
  run: (fn: () => unknown) => fn(),
  confirmChoice: vi.fn(),
  report: vi.fn(),
  notify: vi.fn(),
}))
const json = vi.mocked(call)
const raw = vi.mocked(callRaw)
const path = 'D:\\稿件\\Emoji ✨ #.md'
const body = 'x'.repeat(binaryWriteThreshold)
const meta = { path, version: 'v1', bom: true, eol: 'CRLF', modified: 1 }
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function unpack(bytes: Uint8Array) {
  const stop = bytes.indexOf(10)
  expect(stop).toBeGreaterThan(0)
  return {
    header: JSON.parse(decoder.decode(bytes.subarray(0, stop))),
    text: decoder.decode(bytes.subarray(stop + 1)),
  }
}
function session() {
  const s = new Session({
    switch: vi.fn(),
    freeze: vi.fn(),
    reload: vi.fn(),
    files: vi.fn(),
    tabs: vi.fn(),
    state: vi.fn(),
  })
  const tab = s.create()
  Object.assign(tab, meta)
  return { s, tab }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  json.mockReset().mockImplementation(async (name) => {
    if (name === 'save_file') return { path, version: 'v2' }
  })
  raw.mockReset().mockImplementation(async (name) => {
    if (name === 'supports_binary_write') return true
    if (name === 'save_file_bytes') return { path, version: 'v2' }
  })
  vi.mocked(confirmChoice).mockResolvedValue(2)
})
afterEach(() => vi.useRealTimers())

it('never probes raw IPC or changes the wire format of small documents', async () => {
  const { s, tab } = session()
  s.edit(tab, body.slice(1))
  await s.flushDrafts()
  expect(await s.save()).toBe(true)
  expect(json.mock.calls.map(([name]) => name)).toEqual(['save_draft', 'save_file', 'remove_draft'])
  expect(raw).not.toHaveBeenCalled()
})

it('probes once and transmits exact UTF-8 data, draft identity and version metadata', async () => {
  const { s, tab } = session()
  const text = '\ufeff\n中文 文稿 👩‍🔬 e\u0301\n"\\\n' + body + '\n'
  s.edit(tab, text)
  await s.flushDrafts()
  expect(await s.save()).toBe(true)
  expect(raw.mock.calls.map(([name]) => name)).toEqual([
    'supports_binary_write',
    'save_draft_bytes',
    'save_file_bytes',
  ])
  expect(Array.from(raw.mock.calls[0][1])).toEqual([73, 80, 1])
  const common = { path, version: 'v1', bom: true, eol: 'CRLF' }
  expect(unpack(raw.mock.calls[1][1])).toEqual({ header: { ...common, id: tab.id }, text })
  expect(unpack(raw.mock.calls[2][1])).toEqual({ header: { ...common, force: false }, text })
  expect(json.mock.calls.map(([name]) => name)).toEqual(['remove_draft'])
  expect(tab.version).toBe('v2')
  expect(dirty(tab)).toBe(false)
})

it.each(['unsupported', 'failed'])('uses JSON when the capability check is %s', async (reason) => {
  if (reason === 'failed') raw.mockRejectedValueOnce(Error('unavailable'))
  else raw.mockResolvedValueOnce(false)
  const { s, tab } = session()
  s.edit(tab, body)
  await s.flushDrafts()
  expect(await s.save()).toBe(true)
  expect(raw).toHaveBeenCalledTimes(1)
  expect(json.mock.calls.map(([name]) => name)).toEqual(['save_draft', 'save_file', 'remove_draft'])
})

it('does not retry a dispatched write after an ambiguous error, or remove its draft', async () => {
  const { s, tab } = session()
  s.edit(tab, body)
  await s.flushDrafts()
  raw.mockRejectedValueOnce(Error('response lost'))
  expect(await s.save()).toBe(false)
  expect(report).toHaveBeenCalledTimes(1)
  expect(raw.mock.calls.filter(([name]) => name === 'save_file_bytes')).toHaveLength(1)
  expect(json).not.toHaveBeenCalled()
  expect(dirty(tab)).toBe(true)
  expect(tab.draftCreated).toBe(true)
})

it('does not retry or silently overwrite after a version conflict', async () => {
  const { s, tab } = session()
  s.edit(tab, body)
  raw.mockResolvedValueOnce(true).mockRejectedValueOnce('CONFLICT')
  expect(await s.save()).toBe(false)
  expect(confirmChoice).toHaveBeenCalledTimes(1)
  expect(raw).toHaveBeenCalledTimes(2)
  expect(json).not.toHaveBeenCalled()
  expect(tab.external).toBe('changed')
  expect(tab.version).toBe('v1')
})

it('preserves the original snapshot if input continues during transport detection', async () => {
  const { s, tab } = session()
  let release!: () => void
  raw.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve(true)
      }),
  )
  s.edit(tab, body)
  const save = s.save()
  s.edit(tab, body + '补充段落')
  release()
  expect(await save).toBe(true)
  expect(unpack(raw.mock.calls[1][1]).text).toBe(body)
  const draft = unpack(raw.mock.calls[2][1])
  expect(draft.text).toBe(tab.text)
  expect(draft.header.version).toBe('v2')
  expect(dirty(tab)).toBe(true)
  expect(raw.mock.calls.filter(([name]) => name === 'supports_binary_write')).toHaveLength(1)
})

it('avoids truncation when UTF-8 expands with little change to the character count', () => {
  const input = new TextEncoder().encode(JSON.stringify(meta) + '\n' + body)
  decodeFile(input.buffer)
  for (const text of ['漢'.repeat(body.length), '🌲'.repeat(body.length / 2), body]) {
    const bytes = encodeWrite({ path, text })!
    expect(unpack(bytes)).toEqual({ header: { path }, text })
    expect(bytes.byteLength).toBeLessThanOrEqual(bytes.buffer.byteLength)
  }
  const compact = encodeWrite({ path, text: body + 'a' })!
  expect(compact.buffer.byteLength).toBeLessThan(body.length * 1.05)
})

it('never substitutes a replacement character for an unpaired surrogate', () => {
  expect(encodeWrite({ text: body + '\ud800' })).toBeUndefined()
  expect(encodeWrite({ text: '\udfff' + body })).toBeUndefined()
  expect(encodeWrite({ text: '\ud83c\udf32' + body })).toBeDefined()
})

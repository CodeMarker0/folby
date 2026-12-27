// @vitest-environment jsdom
import { describe, expect, vi, it, beforeEach, afterEach } from 'vitest'
import { Session } from '../src/session'
import { call } from '../src/host'
import { asSettings } from '../src/document'
import { decodeFile } from '../src/buffers'

vi.mock('../src/host', () => ({ desktop: false, call: vi.fn() }))
vi.mock('../src/ui', () => ({
  report: vi.fn(),
  notify: vi.fn(),
  confirmChoice: vi.fn(),
  run: (fn: () => unknown) => fn(),
}))
const io = vi.mocked(call)
const make = () =>
  new Session({
    tabs: vi.fn(),
    switch: vi.fn(),
    state: vi.fn(),
    files: vi.fn(),
    freeze: vi.fn(),
    reload: vi.fn(),
  })
const file = (path: string) => ({
  path,
  version: 'abc',
  text: 'Hello ' + path,
  bom: false,
  eol: 'LF',
  modified: 1000,
})
const point = { top: 3, anchor: 2, head: 7, offset: 1, atStart: false }
const openFiles = Array.from({ length: 70 }, (_, n) => '文稿' + n + '.md')
const settings = () =>
  asSettings({
    opened: openFiles,
    active: openFiles[20],
    positions: [{ path: openFiles[20], version: 'abc', point }],
  })
beforeEach(() => {
  vi.useFakeTimers()
  io.mockReset().mockImplementation(async (name, args) =>
    name === 'read_file' ? file(String(args?.path)) : null,
  )
})
afterEach(() => vi.useRealTimers())
describe('restored tabs', () => {
  it('reads just the active file, and loads another once on demand', async () => {
    const s = make()
    s.settings = settings()
    await s.restorePrevious()
    expect(s.tabs).toHaveLength(70)
    expect(io).toHaveBeenCalledTimes(1)
    expect(s.active?.point).toEqual(point)
    expect(s.tabs[5].deferred).toBe(true)
    await Promise.all([s.open(openFiles[5]), s.open(openFiles[5])])
    expect(s.active?.text).toBe('Hello ' + openFiles[5])
    expect(io).toHaveBeenCalledTimes(2)
    expect(s.tabs[5].deferred).toBe(false)
  })
  it('never uses positions from another disk version', async () => {
    const s = make()
    s.settings = settings()
    s.settings.positions[0].version = 'old'
    await s.restorePrevious()
    expect(s.active).toBeDefined()
    expect(s.active?.point).toBeUndefined()
    const modified = asSettings({
      positions: [null, { point: null }, { path: 'p', version: 'v', point: { ...point, head: -100 } }],
    })
    expect(modified.positions).toEqual([])
  })
  it('preserves marks for unloaded documents, clears them if restore is disabled', async () => {
    const s = make()
    s.settings = settings()
    s.settings.positions.push({ path: openFiles[0], version: 'version7', point })
    await s.restorePrevious()
    s.initialized = true
    await s.remember(true)
    expect(s.settings.positions).toHaveLength(2)
    s.settings.restore = false
    await s.remember(true)
    expect(s.settings.opened).toEqual([])
    expect(s.settings.positions).toEqual([])
  })
  it('closing a deferred tab does no disk work, closing active wakes the next one', async () => {
    const s = make()
    s.settings = settings()
    await s.restorePrevious()
    io.mockClear()
    await s.close(s.tabs[0])
    expect(io).not.toHaveBeenCalled()
    await s.close()
    expect(s.active?.path).toBe(openFiles[21])
    expect(s.tabs).toHaveLength(68)
    expect(s.active?.text).toContain(openFiles[21])
  })
  it('a tab closed before its read completes must not reopen', async () => {
    const s = make()
    s.settings = settings()
    await s.restorePrevious()
    let complete!: (doc: unknown) => void
    io.mockImplementationOnce(
      () =>
        new Promise((r) => {
          complete = r
        }),
    )
    const open = s.open(openFiles[1])
    await s.close(s.tabs[1])
    complete(file(openFiles[1]))
    await expect(open).rejects.toThrow()
    expect(s.find(openFiles[1])).toBeUndefined()
    expect(s.active?.path).toBe(openFiles[20])
  })
  it('does not discard a blank tab with an uncommitted IME transaction', async () => {
    const s = make()
    const original = s.create()
    s.callbacks.beforeLeave = (tab) => {
      if (tab === original) s.edit(tab, '候选文字')
    }
    await s.open('选中.md')
    expect(s.tabs).toHaveLength(2)
    expect(original.text).toBe('候选文字')
  })
  it('coalesces pending drafts without losing the final revision', async () => {
    const s = make()
    const tab = s.create('一')
    let release!: () => void
    io.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          release = r
        }),
    )
    const start = s.flushDrafts()
    await vi.advanceTimersByTimeAsync(1)
    for (const text of ['二', '第三段', '定稿']) {
      s.edit(tab, text)
      void s.flushDrafts()
    }
    release()
    await start
    await s.flushDrafts()
    expect(io.mock.calls.filter((c) => c[0] === 'save_draft').map((c) => c[1]?.text)).toEqual([
      '一',
      '定稿',
    ])
  })
})
it('reads binary UTF-8 frames without trimming content or a literal BOM', () => {
  const raw = file('中文文件.md')
  const text = '\uFEFF\n\n多行💡\n'
  const frame = new TextEncoder().encode(JSON.stringify(raw) + '\n' + text)
  expect(decodeFile(frame.buffer)).toEqual({ ...raw, text })
  expect(() => decodeFile(new Uint8Array([0, 255, 1]).buffer)).toThrow()
  expect(() => decodeFile(new TextEncoder().encode('{}\nhello').buffer)).toThrow()
})

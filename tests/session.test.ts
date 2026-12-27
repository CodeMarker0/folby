// @vitest-environment jsdom
import { vi, expect, it, beforeEach, afterEach } from 'vitest'
import { Session, dirty } from '../src/session'
import { call } from '../src/host'
import { confirmChoice } from '../src/ui'

vi.mock('../src/host', () => ({ call: vi.fn(), desktop: false }))
vi.mock('../src/ui', () => ({
  confirmChoice: vi.fn(),
  notify: vi.fn(),
  run: (fn: () => void) => fn(),
  report: vi.fn(),
}))
const ipc = vi.mocked(call)
const dialog = vi.mocked(confirmChoice)
const doc = (path: string, text = '原稿') => ({
  path,
  text,
  bom: true,
  eol: 'CRLF',
  modified: 1234,
  version: 'v1',
})
function defer<T = unknown>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
function makeSession() {
  const frozen: boolean[] = []
  const show: string[] = []
  const s: Session = new Session({
    state: vi.fn(),
    tabs: vi.fn(),
    files: vi.fn(),
    reload: vi.fn(),
    freeze: (value) => frozen.push(value),
    switch: () => {
      if (s.active) show.push(s.active.text)
    },
  })
  return { s, frozen, show }
}
beforeEach(() => {
  vi.useFakeTimers()
  ipc.mockReset().mockImplementation(async (name, args) => {
    if (name === 'read_file') return doc(String(args?.path))
    if (name === 'save_file') return { path: args?.path, version: 'v2' }
    if (name === 'list_drafts') return []
    return undefined
  })
  dialog.mockReset()
})
afterEach(() => vi.useRealTimers())

it('opening a history copy activates the complete text and schedules a draft', async () => {
  const { s, show } = makeSession()
  const t = s.create('历史内容')
  expect(show).toEqual(['历史内容'])
  expect(dirty(t)).toBe(true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(ipc).toHaveBeenCalledWith(
    'save_draft',
    expect.objectContaining({ text: '历史内容', path: null }),
  )
})

it('does not overwrite edits made during an in-flight save', async () => {
  const { s } = makeSession()
  const tab = await s.open('A.md')
  s.edit(tab, '第一段')
  const saved = defer()
  ipc.mockImplementationOnce(() => saved.promise)
  const saving = s.save()
  s.edit(tab, '第一段加上第二段')
  saved.resolve({ path: 'A.md', version: 'v2' })
  expect(await saving).toBe(true)
  expect(tab.saved).toBe('第一段')
  expect(dirty(tab)).toBe(true)
  expect(ipc).toHaveBeenLastCalledWith(
    'save_draft',
    expect.objectContaining({ text: '第一段加上第二段', version: 'v2' }),
  )
  await s.save()
  expect(dirty(tab)).toBe(false)
})

it('orders draft writes before deletions on discard, and freezes input', async () => {
  const { s, frozen } = makeSession()
  const write = defer()
  ipc.mockImplementationOnce(() => write.promise)
  const tab = s.create('保留')
  await vi.advanceTimersByTimeAsync(1000)
  dialog.mockResolvedValue(1)
  const closing = s.close(tab)
  await vi.advanceTimersByTimeAsync(1)
  expect(frozen).toEqual([true])
  expect(ipc).not.toHaveBeenCalledWith('remove_draft', expect.anything())
  write.resolve(null)
  await closing
  expect(ipc).toHaveBeenLastCalledWith('remove_draft', { id: tab.id })
  expect(frozen).toEqual([true, false])
})

it('cancelling quit on the second dirty tab keeps the first draft', async () => {
  const { s, frozen } = makeSession()
  const first = s.create('第一份')
  s.create('第二份')
  await s.flushDrafts()
  dialog.mockResolvedValueOnce(1).mockResolvedValueOnce(2)
  expect(await s.quit()).toBe(false)
  expect(s.tabs).toHaveLength(2)
  expect(frozen).toEqual([true, false])
  expect(ipc).not.toHaveBeenCalledWith('remove_draft', { id: first.id })
})

it('reload cannot race a concurrent save-as or a rename', async () => {
  const { s } = makeSession()
  const tab = await s.open('A.md')
  const read = defer()
  ipc.mockImplementationOnce(() => read.promise)
  const refresh = s.reload(tab)
  expect(await s.save(tab, true)).toBe(false)
  await expect(s.rename('A.md', 'B.md')).rejects.toThrow()
  s.edit(tab, '等待期间的输入')
  read.resolve(doc('A.md', '外部版本'))
  await expect(refresh).rejects.toThrow()
  expect(tab.path).toBe('A.md')
  expect(tab.text).toBe('等待期间的输入')
  expect(tab.busy).toBe(false)
})

it('a slow earlier request may open in the background but cannot take focus', async () => {
  const { s } = makeSession()
  const read = defer()
  ipc.mockImplementationOnce(() => read.promise)
  const old = s.open('旧.md')
  const newer = await s.open('新.md')
  read.resolve(doc('旧.md'))
  await old
  expect(s.active).toBe(newer)
  expect(s.tabs).toHaveLength(2)
})

it('keeps a copy and asks before closing a missing file', async () => {
  const { s } = makeSession()
  const t = await s.open('A.md')
  ipc.mockResolvedValueOnce('missing')
  await s.check(t)
  expect(ipc).toHaveBeenCalledWith('save_draft', expect.objectContaining({ id: t.id }))
  dialog.mockResolvedValue(2)
  await s.close()
  expect(s.active).toBe(t)
  expect(t.external).toBe('missing')
})

it('recovery and historical preview stay protected from automatic saves', async () => {
  const { s } = makeSession()
  const t = await s.open('A.md')
  s.settings.autosave = true
  t.fromHistory = true
  s.edit(t, '历史')
  await vi.advanceTimersByTimeAsync(3000)
  expect(ipc).not.toHaveBeenCalledWith('save_file', expect.anything())
  await s.save()
  expect(t.fromHistory).toBe(false)
  s.edit(t, '手动确认之后再编辑')
  await vi.advanceTimersByTimeAsync(2300)
  expect(t.saved).toBe(t.text)
})

it('a cancelled conflict never forces an overwrite', async () => {
  const { s } = makeSession()
  const t = await s.open('A.md')
  s.edit(t, '不能丢')
  ipc.mockRejectedValueOnce('CONFLICT')
  dialog.mockResolvedValue(2)
  expect(await s.save()).toBe(false)
  expect(t.external).toBe('changed')
  expect(t.text).toBe('不能丢')
  expect(ipc).not.toHaveBeenCalledWith('save_file', expect.objectContaining({ force: true }))
})

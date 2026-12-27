// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { call } from '../src/host'
import { asSettings } from '../src/document'
import { setLocale } from '../src/i18n'
import { Session, dirty } from '../src/session'
import { confirmChoice, notify } from '../src/ui'

vi.mock('../src/host', () => ({ desktop: false, call: vi.fn() }))
vi.mock('../src/ui', () => ({
  confirmChoice: vi.fn(),
  notify: vi.fn(),
  report: vi.fn(),
  run: (fn: () => unknown) => fn(),
}))
const io = vi.mocked(call)
const dialog = vi.mocked(confirmChoice)
const file = (path: string, text = '原稿') => ({
  path,
  text,
  bom: false,
  eol: 'LF',
  version: 'v1',
  modified: 100,
})
function hold<T = unknown>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { resolve, promise }
}
const make = () =>
  new Session({
    switch: vi.fn(),
    waiting: vi.fn(),
    freeze: vi.fn(),
    reload: vi.fn(),
    files: vi.fn(),
    tabs: vi.fn(),
    state: vi.fn(),
  })
const opened = ['D:/书稿/a.md', 'D:/书稿/b.md']
const prefs = () =>
  asSettings({
    language: 'zh-CN',
    initialized: true,
    restore: true,
    root: 'D:/书稿',
    opened,
    active: opened[1],
    positions: [
      {
        path: opened[1],
        version: 'v1',
        point: { top: 0, anchor: 1, head: 2, offset: 1, atStart: true },
      },
    ],
  })

beforeEach(() => {
  vi.useFakeTimers()
  setLocale('zh-CN')
  io.mockReset().mockImplementation(async (name, args) => {
    if (name === 'read_file') return file(String(args?.path))
    if (name === 'list_drafts' || name === 'get_recent') return []
    if (name === 'check_file') return 'unchanged'
  })
  dialog.mockReset().mockResolvedValue(2)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('closes the last untitled tab without creating a replacement or consuming a number', async () => {
  const s = make()
  s.initialized = true
  const blank = s.create()
  await s.close()
  await s.close()
  expect(s.active).toBeUndefined()
  expect(s.tabs).toEqual([])
  expect(s.callbacks.switch).toHaveBeenLastCalledWith(blank)
  expect(await s.save()).toBe(false)
  expect(dialog).not.toHaveBeenCalled()
  await s.remember(true)
  expect(s.settings).toMatchObject({ emptyWorkspace: true, opened: [], active: '' })
  expect(s.create().name).toBe('未命名 2')
  await s.remember(true)
  expect(s.settings.emptyWorkspace).toBe(false)
})

it('can quit with zero tabs and persists only the empty workspace', async () => {
  const s = make()
  s.initialized = true
  await s.open(opened[0])
  await s.close()
  expect(s.canReopen).toBe(true)
  expect(await s.quit()).toBe(true)
  expect(io).toHaveBeenLastCalledWith('save_settings', {
    settings: expect.objectContaining({ emptyWorkspace: true, active: '', opened: [], positions: [] }),
  })
  expect(dialog).not.toHaveBeenCalled()
})

it('keeps the workspace empty after a cancelled file read and ignores its late result', async () => {
  const s = make()
  s.initialized = true
  s.create()
  await s.close()
  const read = hold()
  io.mockImplementationOnce(() => read.promise)
  const pending = s.open(opened[0])
  expect(s.navigating).toBe(true)
  s.cancelNavigation()
  read.resolve(file(opened[0]))
  await pending
  expect(s.tabs).toEqual([])
  expect(s.active).toBeUndefined()
  expect(s.navigating).toBe(false)
})

it('does not synthesize a blank tab while waking the last deferred document', async () => {
  const s = make()
  s.initialized = true
  await s.open(opened[0])
  s.defer([opened[1]])
  const read = hold()
  io.mockImplementationOnce(() => read.promise)
  const closing = s.close()
  await vi.advanceTimersByTimeAsync(1)
  expect(s.navigating).toBe(true)
  expect(s.tabs.map((tab) => tab.path)).toEqual([opened[1]])
  expect(s.active).toBeUndefined()
  read.resolve(Promise.reject(Error('offline')))
  await expect(closing).rejects.toThrow('offline')
  expect(s.tabs[0].deferred).toBe(true)
  await s.close(s.tabs[0])
  expect(s.tabs).toEqual([])
  expect(s.create().name).toBe('未命名')
})

it('keeps the same blank while a deferred neighbor loads, fails and retries', async () => {
  const s = make()
  s.defer([opened[0]])
  const blank = s.create()
  const pending = hold()
  io.mockImplementationOnce(() => pending.promise)
  const closing = s.close()
  await vi.advanceTimersByTimeAsync(1)
  expect(s.navigating).toBe(true)
  expect(s.active).toBe(blank)
  pending.resolve(Promise.reject(Error('offline')))
  await expect(closing).rejects.toThrow('offline')
  expect(s.active).toBe(blank)
  expect(s.tabs).toHaveLength(2)
  expect(s.tabs[0].deferred).toBe(true)
  await s.close()
  expect(s.tabs).toEqual([s.active])
  expect(s.active?.path).toBe(opened[0])
  expect(s.create().name).toBe('未命名 2')
})

it('keeps edits made after cancelling the switch to the only deferred neighbor', async () => {
  const s = make()
  const blank = s.create()
  s.defer([opened[0]])
  const read = hold()
  io.mockImplementationOnce(() => read.promise)
  const closing = s.close()
  s.cancelNavigation()
  s.edit(blank, '继续写作')
  read.resolve(file(opened[0]))
  await closing
  expect(s.active).toBe(blank)
  expect(s.active?.text).toBe('继续写作')
  expect(s.tabs[1].deferred).toBe(true)
})

it('deduplicates Windows aliases while waking a tab, including the foreground wait', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
  const s = make()
  const a = await s.open(opened[0])
  s.defer([opened[1]])
  const read = hold()
  io.mockClear().mockImplementationOnce(() => read.promise)
  const first = s.open(opened[1])
  const later = s.open('d:\\书稿\\B.md')
  expect(s.active).toBe(a)
  expect(s.navigating).toBe(true)
  expect(io).toHaveBeenCalledTimes(1)
  read.resolve(file(opened[1]))
  const [firstTab, secondTab] = await Promise.all([first, later])
  expect(firstTab).toBe(secondTab)
  expect(s.active).toBe(secondTab)
  expect(s.navigating).toBe(false)
  expect(s.callbacks.waiting).toHaveBeenLastCalledWith(null)
})

it('can cancel, retry and edit while a detached disk read has yet to return', async () => {
  const s = make()
  const a = await s.open(opened[0])
  s.defer([opened[1]])
  const read = hold()
  io.mockImplementationOnce(() => read.promise)
  const stale = s.open(opened[1])
  expect(s.tabs[1].loading).toBe(true)
  s.cancelNavigation()
  expect(s.tabs[1].loading).toBe(false)
  expect(s.navigating).toBe(false)
  expect(s.active).toBe(a)
  const retry = await s.open(opened[1])
  s.edit(retry, '第二次打开后输入')
  read.resolve(file(opened[1], '迟到的旧数据'))
  await stale
  await s.flushDrafts()
  expect(s.active).toBe(retry)
  expect(s.tabs).toHaveLength(2)
  expect(retry.text).toBe('第二次打开后输入')
  expect(dirty(retry)).toBe(true)
  expect(io).toHaveBeenLastCalledWith(
    'save_draft',
    expect.objectContaining({
      path: opened[1],
      text: retry.text,
    }),
  )
})

it('does not run Save As on an empty placeholder after the shared read is canceled', async () => {
  const s = make()
  await s.open(opened[0])
  s.defer([opened[1]])
  const read = hold()
  io.mockImplementationOnce(() => read.promise)
  const pending = s.open(opened[1])
  const as = s.save(s.tabs[1], true)
  s.cancelNavigation()
  read.resolve(file(opened[1]))
  await pending
  expect(await as).toBe(false)
  expect(s.tabs[1].deferred).toBe(true)
  expect(io).not.toHaveBeenCalledWith('pick_save', expect.anything())
})

it('keeps 1.0 tabs covered by the last 24 grants, the open folder or recent entries', async () => {
  const s = make()
  const paths = Array.from({ length: 32 }, (_, i) => 'D:/目录' + i + '/文稿.md')
  io.mockResolvedValueOnce({
    initialized: true,
    restore: true,
    opened: paths,
    active: paths[0],
    root: 'D:/目录1',
    width: 880,
    theme: 'dark',
    goal: 850,
    language: 'zh-CN',
  }).mockResolvedValueOnce([
    { path: paths[2], isDir: false },
    { path: 'D:/目录4', isDir: true },
  ])
  await s.load()
  await s.restorePrevious()
  expect(s.settings.opened).toEqual([paths[1], paths[2], paths[4], ...paths.slice(-24)])
  expect(s.settings).toMatchObject({ width: 880, theme: 'dark', goal: 850 })
  expect(s.active?.path).toBe(paths[1])
  expect(io.mock.calls.filter(([name]) => name === 'read_file')).toEqual([
    ['read_file', { path: paths[1] }],
  ])
})

it('keeps the previous session lazy behind a document opened by the shell', async () => {
  const s = make()
  s.settings = prefs()
  const launched = await s.open('D:/外部.md', true, true)
  await s.restorePrevious()
  s.initialized = true
  await s.remember(true)
  expect(s.tabs.map((t) => t.path)).toEqual([launched.path, ...opened])
  expect(s.tabs.slice(1).every((t) => t.deferred)).toBe(true)
  expect(s.active).toBe(launched)
  expect(s.settings.opened).toEqual([launched.path, ...opened])
  expect(s.settings.active).toBe(launched.path)
  expect(s.settings.positions).toEqual(prefs().positions)
})

it('skipping a blocked startup read retains the active path, other tabs and bookmarks', async () => {
  const s = make()
  s.settings = prefs()
  const read = hold()
  io.mockImplementationOnce(() => read.promise)
  const pending = s.restorePrevious()
  s.skipStartup()
  await pending
  const blank = s.create()
  s.initialized = true
  await s.remember(true)
  read.resolve(file(opened[1]))
  await vi.advanceTimersByTimeAsync(10)
  expect(s.active).toBe(blank)
  expect(s.tabs[1].deferred).toBe(true)
  expect(io).toHaveBeenCalledTimes(2)
  expect(io).toHaveBeenLastCalledWith('save_settings', { settings: prefs() })
})

it('never writes the defaults back after skipping a blocked settings load', async () => {
  const s = make()
  const read = hold()
  io.mockImplementationOnce(() => read.promise)
  const pending = s.load()
  s.skipStartup()
  await pending
  s.initialized = true
  s.create()
  await s.remember(true)
  read.resolve(prefs())
  await vi.advanceTimersByTimeAsync(1000)
  expect(io).toHaveBeenCalledTimes(1)
  expect(io).toHaveBeenCalledWith('load_settings')
})

it('waits for a pending disk check before closing the only copy of a missing file', async () => {
  const s = make()
  const tab = await s.open(opened[0])
  const check = hold()
  io.mockImplementationOnce(() => check.promise)
  const checking = s.check(tab)
  const closing = s.close(tab)
  await vi.advanceTimersByTimeAsync(180)
  expect(s.closing).toBe(true)
  check.resolve('missing')
  await Promise.all([checking, closing])
  expect(dialog.mock.calls[0][0]).toBe('原文件已不在磁盘上')
  expect(s.active).toBe(tab)
  expect(tab.external).toBe('missing')
  expect(io).toHaveBeenCalledWith('save_draft', expect.objectContaining({ id: tab.id, text: tab.text }))
  expect(s.closing).toBe(false)
})

it('protects an unverified copy on repeated close until a new disk check succeeds', async () => {
  const s = make()
  const tab = await s.open(opened[0])
  const check = hold()
  io.mockImplementationOnce(() => check.promise)
  const checking = s.check(tab)
  const quitting = s.quit()
  await vi.advanceTimersByTimeAsync(651)
  expect(await quitting).toBe(false)
  expect(s.closing).toBe(false)
  expect(dialog.mock.calls[0][0]).toBe('尚未确认原文件状态')
  expect(tab.external).toBeUndefined()
  expect(io).toHaveBeenCalledWith('save_draft', expect.objectContaining({ id: tab.id, text: tab.text }))
  await s.close(tab)
  expect(dialog).toHaveBeenCalledTimes(2)
  expect(s.active).toBe(tab)
  const latest = hold()
  io.mockImplementationOnce(() => latest.promise)
  const confirmed = s.check(tab)
  check.resolve('missing')
  await checking
  expect(tab.external).toBeUndefined()
  latest.resolve('unchanged')
  await confirmed
  expect(io).toHaveBeenLastCalledWith('remove_draft', { id: tab.id })
  await s.close(tab)
  expect(dialog).toHaveBeenCalledTimes(2)
  expect(s.tabs).not.toContain(tab)
})

it('unfreezes the window without dropping a tab if its save is still blocked', async () => {
  const s = make()
  const tab = await s.open(opened[0])
  s.edit(tab, '写入等待中')
  const write = hold()
  io.mockImplementationOnce(() => write.promise)
  const saving = s.save(tab)
  const closing = s.close(tab)
  await vi.advanceTimersByTimeAsync(1201)
  await closing
  expect(s.closing).toBe(false)
  expect(s.active).toBe(tab)
  expect(notify).toHaveBeenCalledWith('文稿操作尚未完成，请稍后再关闭')
  s.edit(tab, '补充一段')
  write.resolve({ path: opened[0], version: 'v2' })
  await saving
  expect(tab.saved).toBe('写入等待中')
  expect(tab.text).toBe('补充一段')
  expect(dirty(tab)).toBe(true)
})

it('waits for a Save As decision but cancels closing when the actual write stalls', async () => {
  const s = make()
  const tab = s.create('从未保存')
  await s.flushDrafts()
  const picker = hold()
  const write = hold()
  io.mockImplementationOnce(() => picker.promise).mockImplementationOnce(() => write.promise)
  dialog.mockResolvedValueOnce(0)
  const closing = s.close(tab)
  await vi.advanceTimersByTimeAsync(10000)
  expect(s.closing).toBe(true)
  picker.resolve(opened[0])
  await vi.advanceTimersByTimeAsync(3000)
  expect(s.closing).toBe(false)
  expect(s.active).toBe(tab)
  await closing
  s.edit(tab, '恢复编辑后新增')
  write.resolve({ path: opened[0], version: 'v2' })
  await tab.saving
  expect(tab.saved).toBe('从未保存')
  expect(io).toHaveBeenLastCalledWith('save_draft', expect.objectContaining({ text: tab.text }))
})

it('leaves drafts intact and the editor usable when preferences cannot be flushed', async () => {
  const s = make()
  const tab = s.create('未保存的修改')
  await s.flushDrafts()
  s.initialized = true
  const write = hold()
  io.mockImplementationOnce(() => write.promise)
  dialog.mockResolvedValueOnce(1)
  const quitting = s.quit()
  await vi.advanceTimersByTimeAsync(3000)
  expect(s.closing).toBe(false)
  expect(await quitting).toBe(false)
  write.resolve(null)
  await s.remember(true)
  expect(io).not.toHaveBeenCalledWith('remove_draft', expect.anything())
  expect(s.active).toBe(tab)
})

it('rebuilds already removed drafts if another tab stalls during quit cleanup', async () => {
  const s = make()
  const first = s.create('甲稿内容')
  const second = s.create('乙稿内容')
  await s.flushDrafts()
  const removal = hold()
  io.mockClear()
    .mockResolvedValueOnce(null)
    .mockImplementationOnce(() => removal.promise)
  dialog.mockResolvedValue(1)
  const quitting = s.quit()
  await vi.advanceTimersByTimeAsync(3000)
  expect(s.closing).toBe(false)
  expect(await quitting).toBe(false)
  expect(io).toHaveBeenCalledWith(
    'save_draft',
    expect.objectContaining({ id: first.id, text: first.text }),
  )
  s.edit(second, '乙稿续写')
  removal.resolve(null)
  await s.flushDrafts()
  expect(io).toHaveBeenLastCalledWith(
    'save_draft',
    expect.objectContaining({ id: second.id, text: second.text }),
  )
  expect(s.tabs).toEqual([first, second])
})

it('rebuilds discarded drafts on partial failure before surfacing the disk error', async () => {
  const s = make()
  const first = s.create('甲稿内容')
  const second = s.create('乙稿内容')
  await s.flushDrafts()
  io.mockClear().mockResolvedValueOnce(null).mockRejectedValueOnce(Error('disk unavailable'))
  dialog.mockResolvedValue(1)
  await expect(s.quit()).rejects.toThrow('disk unavailable')
  expect(s.closing).toBe(false)
  await s.flushDrafts()
  for (const tab of [first, second]) {
    expect(io).toHaveBeenCalledWith(
      'save_draft',
      expect.objectContaining({ id: tab.id, text: tab.text }),
    )
  }
})

it('serializes the next save behind the original write after a close timeout', async () => {
  const s = make()
  const tab = await s.open(opened[0])
  const first = hold()
  const second = hold()
  let count = 0
  io.mockClear().mockImplementation(async (name) => {
    if (name === 'save_file') return ++count === 1 ? first.promise : second.promise
  })
  s.edit(tab, '第一次保存')
  dialog.mockResolvedValueOnce(0)
  const closing = s.close()
  await vi.advanceTimersByTimeAsync(3000)
  await closing
  expect(tab.saving).toBeDefined()
  s.edit(tab, '超时之后')
  const queued = s.save()
  await vi.advanceTimersByTimeAsync(1000)
  expect(count).toBe(1)
  first.resolve({ path: opened[0], version: 'v2' })
  await vi.advanceTimersByTimeAsync(1)
  expect(count).toBe(2)
  expect(tab.saved).toBe('第一次保存')
  expect(
    io.mock.calls
      .filter(([name]) => name === 'save_file')
      .map(([, args]) => [args?.text, args?.version]),
  ).toEqual([
    ['第一次保存', 'v1'],
    ['超时之后', 'v2'],
  ])
  s.edit(tab, '第三次输入')
  second.resolve({ path: opened[0], version: 'v3' })
  expect(await queued).toBe(true)
  expect(tab.saved).toBe('超时之后')
  expect(tab.text).toBe('第三次输入')
  expect(io).toHaveBeenLastCalledWith(
    'save_draft',
    expect.objectContaining({ text: tab.text, version: 'v3' }),
  )
})

it('does not close or offer discard while a queued save takes over from the first one', async () => {
  const s = make()
  const tab = await s.open(opened[0])
  const first = hold()
  const second = hold()
  let count = 0
  io.mockImplementation(async (name) => {
    if (name === 'save_file') return ++count === 1 ? first.promise : second.promise
  })
  s.edit(tab, '原来一段')
  const saving = s.save()
  s.edit(tab, '追加内容')
  const next = s.save()
  const closing = s.close()
  first.resolve({ path: opened[0], version: 'v2' })
  await vi.advanceTimersByTimeAsync(1500)
  await closing
  expect(dialog).not.toHaveBeenCalled()
  expect(s.active).toBe(tab)
  second.resolve({ path: opened[0], version: 'v3' })
  expect(await Promise.all([saving, next])).toEqual([true, true])
  expect(tab.saved).toBe('追加内容')
})

it('does not present an overdue overwrite dialog after a close timeout and a tab switch', async () => {
  const s = make()
  const tab = await s.open(opened[0])
  s.edit(tab, '第一版')
  const write = hold()
  io.mockImplementationOnce(() => write.promise.then(() => Promise.reject('CONFLICT')))
  dialog.mockResolvedValueOnce(0)
  const closing = s.close()
  await vi.advanceTimersByTimeAsync(2000)
  await closing
  s.edit(tab, '新的修改')
  const other = s.create()
  write.resolve(null)
  expect(await tab.saving).toBe(false)
  await s.flushDrafts()
  expect(s.active).toBe(other)
  expect(dialog).toHaveBeenCalledTimes(1)
  expect(tab.external).toBe('changed')
  expect(tab.text).toBe('新的修改')
  expect(io).toHaveBeenLastCalledWith('save_draft', expect.objectContaining({ text: tab.text }))
})

it('restores the recovery copy if window destruction fails after a confirmed quit', async () => {
  const s = make()
  const tab = s.create('保留恢复副本')
  await s.flushDrafts()
  dialog.mockResolvedValueOnce(1)
  expect(await s.quit()).toBe(true)
  expect(io).toHaveBeenLastCalledWith('remove_draft', { id: tab.id })
  s.resume()
  await s.flushDrafts()
  expect(s.closing).toBe(false)
  expect(io).toHaveBeenLastCalledWith(
    'save_draft',
    expect.objectContaining({ id: tab.id, text: tab.text }),
  )
})

it('does not time out a conflict decision or release another write while it is unresolved', async () => {
  const s = make()
  const tab = await s.open(opened[0])
  s.edit(tab, '需要确认覆盖')
  const choice = hold<number>()
  dialog.mockResolvedValueOnce(0).mockImplementationOnce(() => choice.promise)
  io.mockRejectedValueOnce('CONFLICT').mockImplementation(async (name, args) => {
    if (name === 'save_file' && args?.force) return { path: opened[0], version: 'confirmed' }
  })
  const closing = s.close(tab)
  await vi.advanceTimersByTimeAsync(12000)
  expect(dialog).toHaveBeenCalledTimes(2)
  expect(tab.saving).toBeDefined()
  expect(s.closing).toBe(true)
  choice.resolve(1)
  await closing
  expect(tab.version).toBe('confirmed')
  expect(tab.saved).toBe('需要确认覆盖')
  expect(s.tabs).not.toContain(tab)
})

it('allows an explicit quit retry if only preferences are unavailable', async () => {
  const s = make()
  const tab = s.create('保留到明确确认关闭')
  await s.flushDrafts()
  s.initialized = true
  const blocked = hold()
  io.mockImplementationOnce(() => blocked.promise)
  dialog.mockResolvedValue(1)
  const quitting = s.quit()
  await vi.advanceTimersByTimeAsync(2000)
  expect(await quitting).toBe(false)
  expect(io).not.toHaveBeenCalledWith('remove_draft', expect.anything())
  expect(await s.quit()).toBe(true)
  expect(dialog).toHaveBeenCalledTimes(2)
  expect(io).toHaveBeenLastCalledWith('remove_draft', { id: tab.id })
  blocked.resolve(null)
})

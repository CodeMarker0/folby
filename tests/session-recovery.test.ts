// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { asSettings, type Draft } from '../src/document'
import { call } from '../src/host'
import { setLocale } from '../src/i18n'
import { Session, dirty } from '../src/session'
import { confirmChoice, report } from '../src/ui'

vi.mock('../src/host', () => ({ desktop: true, call: vi.fn(), callRaw: vi.fn() }))
vi.mock('../src/ui', () => ({
  notify: vi.fn(),
  report: vi.fn(),
  confirmChoice: vi.fn(),
  run: (task: () => unknown) => Promise.resolve(task()).catch(report),
}))

const io = vi.mocked(call)
const dialog = vi.mocked(confirmChoice)
const path = 'D:/手稿/雪夜.md'
const alias = 'd:\\手稿\\雪夜.MD'
const file = (name: string, text = '原文', version = 'v1') => {
  const metadata = { path: name, version, bom: true, eol: 'CRLF', modified: 100 }
  return new TextEncoder().encode(JSON.stringify(metadata) + '\n' + text).buffer
}
function pending<T>() {
  let release!: (result: T) => void
  const promise = new Promise<T>((resolve) => {
    release = resolve
  })
  return { promise, release }
}
function make() {
  return new Session({
    switch: vi.fn(),
    beforeLeave: vi.fn(),
    state: vi.fn(),
    tabs: vi.fn(),
    freeze: vi.fn(),
    waiting: vi.fn(),
    files: vi.fn(),
    reload: vi.fn(),
  })
}
function calls(command: string) {
  return io.mock.calls.filter(([name]) => name === command).map(([, args]) => args)
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
  setLocale('zh-CN')
  dialog.mockReset().mockResolvedValue(2)
  io.mockReset().mockImplementation(async (name, args) => {
    if (name === 'pick_save') return path
    if (name === 'save_file') return { path: args?.path, version: 'v2' }
    if (name === 'read_file_bytes') return file(String(args?.path))
    if (name === 'list_draft_ids') return []
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('rejects a second Save As to a Windows alias while the first write is pending', async () => {
  const s = make()
  const first = s.create('第一篇')
  const second = s.create('第二篇')
  const disk = pending<unknown>()
  io.mockResolvedValueOnce(path)
    .mockImplementationOnce(() => disk.promise)
    .mockResolvedValueOnce(alias)
  const writing = s.save(first)
  await vi.advanceTimersByTimeAsync(1)
  expect(calls('save_file')).toHaveLength(1)
  expect(await s.save(second)).toBe(false)
  expect(calls('save_file')).toHaveLength(1)
  expect(dirty(second)).toBe(true)
  await s.flushDrafts()
  expect(calls('save_draft')).toContainEqual(
    expect.objectContaining({ id: second.id, path: null, text: '第二篇' }),
  )
  disk.release({ path, version: 'v2' })
  expect(await writing).toBe(true)
  expect(s.tabs.map((t) => t.path)).toEqual([path, null])
  expect(await s.open(alias)).toBe(first)
})

it('cannot read the previous disk copy or create a deferred placeholder during Save As', async () => {
  const s = make()
  const tab = s.create('另存为内容')
  const disk = pending<unknown>()
  io.mockResolvedValueOnce(path).mockImplementationOnce(() => disk.promise)
  const writing = s.save(tab)
  await vi.advanceTimersByTimeAsync(1)
  s.defer([alias])
  expect(s.tabs).toEqual([tab])
  await expect(s.open(alias)).rejects.toThrow()
  expect(s.navigating).toBe(false)
  expect(calls('read_file_bytes')).toEqual([])
  disk.release({ path, version: 'v2' })
  await writing
  expect(await s.open(alias)).toBe(tab)
  expect(s.tabs).toHaveLength(1)
})

it('an in-flight open excludes Save As, cancel frees the path and stale reads stay detached', async () => {
  const s = make()
  const tab = s.create('现有稿件')
  const disk = pending<ArrayBuffer>()
  io.mockImplementationOnce(() => disk.promise)
  const reading = s.open(alias)
  expect(await s.save(tab, true)).toBe(false)
  expect(calls('save_file')).toEqual([])
  s.cancelNavigation()
  expect(await s.save(tab, true)).toBe(true)
  disk.release(file(alias, '过时的旧稿'))
  await reading
  expect(s.active).toBe(tab)
  expect(s.tabs).toHaveLength(1)
  expect(tab).toMatchObject({ path, text: '现有稿件', saved: '现有稿件', version: 'v2' })
})

it('a failed Save As releases its target while the draft and active tab stay intact', async () => {
  const s = make()
  const tab = s.create('尚未落盘')
  io.mockResolvedValueOnce(path).mockRejectedValueOnce(Error('write denied'))
  expect(await s.save(tab)).toBe(false)
  expect(tab.path).toBeNull()
  expect(dirty(tab)).toBe(true)
  await s.flushDrafts()
  const opened = await s.open(alias)
  expect(opened).not.toBe(tab)
  expect(s.tabs).toEqual([tab, opened])
  expect(calls('save_file')).toHaveLength(1)
  expect(calls('save_draft')).toContainEqual(
    expect.objectContaining({ id: tab.id, text: tab.text, path: null }),
  )
})

it('independent saves finish out of order without closing the edited tab or changing focus', async () => {
  const s = make()
  const a = await s.open(path)
  const b = await s.open('D:/手稿/秋日.md')
  s.edit(a, '甲稿初版')
  s.edit(b, '乙稿初版')
  const delayed = pending<unknown>()
  io.mockImplementationOnce(() => delayed.promise)
  const first = s.save(a)
  const closing = s.close(a)
  await vi.advanceTimersByTimeAsync(1201)
  await closing
  expect(s.active).toBe(b)
  expect(s.closing).toBe(false)
  s.edit(a, '甲稿续写')
  expect(await s.save(b)).toBe(true)
  delayed.release({ path, version: 'a2' })
  expect(await first).toBe(true)
  expect(a).toMatchObject({ text: '甲稿续写', saved: '甲稿初版', version: 'a2' })
  expect(b).toMatchObject({ text: '乙稿初版', saved: '乙稿初版', version: 'v2' })
  expect(s.active).toBe(b)
  expect(calls('save_draft').at(-1)).toMatchObject({ id: a.id, path, text: '甲稿续写', version: 'a2' })
  expect(dialog).not.toHaveBeenCalled()
})

it('the next explicit draft flush retries only failed snapshots without requiring a keystroke', async () => {
  const s = make()
  const a = s.create('第一份')
  const b = s.create('第二份')
  io.mockRejectedValueOnce(Error('disk full'))
  await expect(s.flushDrafts()).rejects.toThrow('disk full')
  await s.flushDrafts()
  await s.flushDrafts()
  expect(calls('save_draft').map((args) => args?.id)).toEqual([a.id, b.id, a.id])
  expect(calls('save_draft').at(-1)).toMatchObject({ text: a.text, id: a.id })
})

it('retrying obsolete draft cleanup after a successful file write never resubmits the document', async () => {
  const s = make()
  const tab = await s.open(path)
  s.edit(tab, '已提交的正文')
  await s.flushDrafts()
  io.mockResolvedValueOnce({ path, version: 'v2' }).mockRejectedValueOnce(Error('cleanup denied'))
  await s.save(tab)
  expect(tab.saved).toBe(tab.text)
  expect(report).toHaveBeenCalled()
  await s.flushDrafts()
  expect(calls('save_file')).toHaveLength(1)
  expect(calls('remove_draft')).toEqual([{ id: tab.id }, { id: tab.id }])
  expect(tab.draftCreated).toBe(false)
})

it('closing and immediately reopening a loading tab does not borrow its obsolete read', async () => {
  const s = make()
  const current = await s.open('D:/手稿/现在.md')
  s.defer([path])
  const old = s.find(path)!
  const read = pending<ArrayBuffer>()
  io.mockImplementationOnce(() => read.promise)
  const stale = s.open(path).catch(() => undefined)
  await s.close(old)
  expect(s.active).toBe(current)
  const fresh = s.open(alias)
  await vi.advanceTimersByTimeAsync(1)
  expect(calls('read_file_bytes')).toHaveLength(3)
  read.release(file(path, '已关闭的版本'))
  const next = await fresh
  await stale
  expect(s.active).toBe(next)
  expect(next.text).toBe('原文')
  expect(s.tabs).toEqual([current, next])
})

it('rapid tab switches share pending reads but late completion cannot replace the active edits', async () => {
  const s = make()
  const a = await s.open(path)
  const targets = ['D:/手稿/甲.md', 'D:/手稿/乙.md', 'D:/手稿/丙.md']
  s.defer(targets)
  const reads = targets.map(() => pending<ArrayBuffer>())
  for (const read of reads) io.mockImplementationOnce(() => read.promise)
  const pendingTabs = Array.from({ length: 60 }, (_, i) => s.open(targets[i % 3]))
  reads[2].release(file(targets[2], '新稿'))
  const chosen = await pendingTabs.at(-1)!
  expect(s.active).toBe(chosen)
  s.edit(chosen, '新稿续写')
  reads[0].release(file(targets[0], '旧稿甲'))
  reads[1].release(file(targets[1], '旧稿乙'))
  await Promise.all(pendingTabs)
  expect(calls('read_file_bytes')).toHaveLength(4)
  expect(s.active).toBe(chosen)
  expect(s.navigating).toBe(false)
  expect(s.tabs.map((tab) => tab.text)).toEqual([a.text, '旧稿甲', '旧稿乙', '新稿续写'])
  await s.flushDrafts()
  expect(calls('save_draft')).toHaveLength(1)
  expect(calls('save_draft')[0]).toMatchObject({ path: targets[2], id: chosen.id, text: '新稿续写' })
})

function draft(id: string, origin: string | null, text: string, version: string | null = 'v1'): Draft {
  return { id, path: origin, text, version, bom: true, eol: 'CRLF', modified: 123 }
}

it('startup isolates damaged drafts and only removes a verified on-disk match', async () => {
  const s = make()
  const missing = 'D:/缺失.md'
  const changed = 'D:/改动.md'
  const records = [
    draft('same', path, '原文'),
    draft('missing', missing, '唯一副本'),
    draft('changed', changed, '草稿', 'older'),
    draft('unsaved', null, '未命名内容', null),
    draft('dirty', 'D:/修改.md', '尚未写回'),
  ]
  io.mockImplementation(async (name, args) => {
    if (name === 'load_settings') return { language: 'zh-CN', autosave: true }
    if (name === 'list_draft_ids') return ['broken', ...records.map((d) => d.id)]
    if (name === 'read_draft') {
      if (args?.id === 'broken') throw Error('bad record')
      return records.find((d) => d.id === args?.id)
    }
    if (name === 'read_file_bytes') {
      if (args?.path === missing) throw Error('missing disk')
      return file(String(args?.path))
    }
  })
  await s.load()
  expect(report).toHaveBeenCalledTimes(1)
  expect(s.tabs.map((t) => t.id)).toEqual(records.map((d) => d.id))
  expect(s.tabs.map((t) => t.external)).toEqual([undefined, 'missing', 'changed', undefined, undefined])
  expect(s.tabs.map((t) => t.recovered)).toEqual([false, true, true, true, true])
  expect(s.tabs.map((t) => t.saved)).toEqual(['原文', null, null, null, '原文'])
  expect(calls('remove_draft')).toEqual([{ id: 'same' }])
  const recovered = s.tabs.at(-1)!
  s.activate(recovered)
  s.edit(recovered, '继续补写')
  await vi.advanceTimersByTimeAsync(3000)
  expect(calls('save_file')).toEqual([])
  expect(calls('save_draft')).toEqual([
    { id: 'dirty', path: recovered.path, version: 'v1', bom: true, eol: 'CRLF', text: recovered.text },
  ])
})

it('recovered copies sharing one Windows path cannot overwrite each other', async () => {
  const s = make()
  io.mockResolvedValueOnce({ language: 'zh-CN' })
    .mockResolvedValueOnce(['new', 'old'])
    .mockResolvedValueOnce(draft('new', path, '新版'))
    .mockResolvedValueOnce(file(path))
    .mockResolvedValueOnce(draft('old', alias, '另一份', 'older'))
    .mockResolvedValueOnce(file(path))
  await s.load()
  const [main, copy] = s.tabs
  expect(main).toMatchObject({ path, version: 'v1', text: '新版', saved: '原文' })
  expect(copy).toMatchObject({ path: null, version: null, text: '另一份', saved: null, recovered: true })
  expect(copy.external).toBeUndefined()
  expect(await s.save(copy)).toBe(false)
  expect(calls('save_file')).toEqual([])
  expect(calls('remove_draft')).toEqual([])
})

it('skipping a stalled desktop draft read retains prior recovered text and ignores the late reply', async () => {
  const s = make()
  const stalled = pending<Draft>()
  io.mockResolvedValueOnce({ language: 'zh-CN' })
    .mockResolvedValueOnce(['first', 'second', 'last'])
    .mockResolvedValueOnce(draft('first', null, '保留', null))
    .mockImplementationOnce(() => stalled.promise)
  const load = s.load()
  await vi.advanceTimersByTimeAsync(1)
  s.skipStartup()
  await load
  stalled.release(draft('second', null, '迟到', null))
  await vi.advanceTimersByTimeAsync(1)
  expect(s.tabs.map((t) => t.text)).toEqual(['保留'])
  expect(calls('read_draft')).toEqual([{ id: 'first' }, { id: 'second' }])
  expect(calls('remove_draft')).toEqual([])
})

it('settings retain valid legacy choices but cannot produce a broken writing goal', () => {
  const legacy = { theme: 'paper', rememberPosition: false, autosave: true, language: 'ja', width: 900 }
  for (const goal of [-1, 0.5, 100_000_000, NaN, Infinity, '500']) {
    expect(asSettings({ ...legacy, goal })).toMatchObject({ ...legacy, goal: 0 })
  }
  expect(asSettings({ ...legacy, goal: 99_999_999 })).toMatchObject({ ...legacy, goal: 99_999_999 })
})

it('case-sensitive volumes can save differently cased paths concurrently', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64')
  const s = make()
  const a = s.create('小写')
  const b = s.create('大写')
  const delayed = pending<unknown>()
  io.mockResolvedValueOnce('/稿件/a.md')
    .mockImplementationOnce(() => delayed.promise)
    .mockResolvedValueOnce('/稿件/A.md')
  const writing = s.save(a)
  await vi.advanceTimersByTimeAsync(1)
  expect(await s.save(b)).toBe(true)
  expect(b.path).toBe('/稿件/A.md')
  delayed.release({ path: '/稿件/a.md', version: 'a2' })
  await writing
  expect(s.tabs.map((t) => t.path)).toEqual(['/稿件/a.md', '/稿件/A.md'])
})

it('a pending rename and Save As cannot claim the same destination in either order', async () => {
  const s = make()
  const original = 'D:/手稿/原名.md'
  const old = await s.open(original)
  const newTab = s.create('另存为稿')
  const moving = pending<string>()
  io.mockImplementationOnce(() => moving.promise)
  const rename = s.rename(original, '雪夜.md')
  expect(await s.save(newTab)).toBe(false)
  expect(calls('save_file')).toEqual([])
  moving.release(path)
  await rename
  expect(old.path).toBe(path)
  expect(newTab.path).toBeNull()

  const next = 'D:/手稿/春光.md'
  const writing = pending<unknown>()
  io.mockResolvedValueOnce(next).mockImplementationOnce(() => writing.promise)
  const save = s.save(newTab)
  await vi.advanceTimersByTimeAsync(1)
  await expect(s.rename(path, '春光.MD')).rejects.toThrow()
  expect(calls('rename_file')).toHaveLength(1)
  writing.release({ path: next, version: 'v2' })
  expect(await save).toBe(true)
  expect(s.tabs.map((t) => t.path)).toEqual([path, next])
})

it('cannot read the old path while an unopened file is moving, or move a pending read', async () => {
  const s = make()
  const active = s.create('笔记')
  const moving = pending<string>()
  io.mockImplementationOnce(() => moving.promise)
  const rename = s.rename(path, '春光.md')
  await expect(s.open(alias)).rejects.toThrow()
  expect(calls('read_file_bytes')).toEqual([])
  moving.release('D:/手稿/春光.md')
  await rename
  const read = pending<ArrayBuffer>()
  io.mockImplementationOnce(() => read.promise)
  const loading = s.open(path)
  await expect(s.rename(alias, '冬日.md')).rejects.toThrow()
  read.release(file(path))
  const reopened = await loading
  expect(calls('rename_file')).toHaveLength(1)
  expect(s.tabs).toEqual([active, reopened])
})

it('a failed rename releases both names without changing version, title or draft origin', async () => {
  const s = make()
  const original = await s.open(path)
  s.edit(original, '未保存的修改')
  io.mockRejectedValueOnce(Error('name in use'))
  await expect(s.rename(path, '冬日.md')).rejects.toThrow('name in use')
  expect(original).toMatchObject({ path, name: '雪夜.md', version: 'v1', busy: false })
  await s.flushDrafts()
  expect(calls('save_draft')[0]).toMatchObject({ path, id: original.id, text: original.text })
  expect(await s.open(alias)).toBe(original)
  expect((await s.open('D:/手稿/冬日.md')).path).toBe('D:/手稿/冬日.md')
})

it('a stale save command cannot write a discarded tab after a different file became active', async () => {
  const s = make()
  const removed = await s.open(path)
  s.edit(removed, '不保存')
  await s.flushDrafts()
  const other = await s.open('D:/手稿/别稿.md')
  dialog.mockResolvedValueOnce(1)
  await s.close(removed)
  expect(s.tabs).toEqual([other])
  expect(await s.save(removed)).toBe(false)
  expect(await s.save(removed, true)).toBe(false)
  expect(calls('pick_save')).toEqual([])
  expect(calls('save_file')).toEqual([])
  expect(calls('remove_draft')).toEqual([{ id: removed.id }])
})

it('a failed obsolete draft in front of a successful newer edit does not schedule another retry', async () => {
  const s = make()
  const tab = s.create('未投递')
  const stalled = pending<void>()
  io.mockImplementationOnce(async () => {
    await stalled.promise
    throw Error('temporary failure')
  })
  const first = s.flushDrafts().catch((e: Error) => e.message)
  await vi.advanceTimersByTimeAsync(1)
  s.edit(tab, '最终正文')
  const latest = s.flushDrafts()
  stalled.release()
  expect(await first).toEqual('temporary failure')
  await latest
  await s.flushDrafts()
  expect(calls('save_draft').map((args) => args?.text)).toEqual(['未投递', '最终正文'])
})

it('timer failures retry on blur, and discarding a tab cancels all remaining recovery work', async () => {
  const s = make()
  const tab = s.create('自动保存失败')
  io.mockRejectedValueOnce(Error('temporarily unavailable'))
  await vi.advanceTimersByTimeAsync(1000)
  expect(report).toHaveBeenCalledTimes(1)
  await Promise.all([s.flushDrafts(), s.flushDrafts()])
  dialog.mockResolvedValueOnce(1)
  await s.close(tab)
  await vi.advanceTimersByTimeAsync(10000)
  await s.flushDrafts()
  expect(calls('save_draft').map((args) => args?.id)).toEqual([tab.id, tab.id])
  expect(calls('remove_draft')).toEqual([{ id: tab.id }])
})

it('failed startup cleanup only retries on a later flush and preserves edits made since recovery', async () => {
  const s = make()
  io.mockResolvedValueOnce({ language: 'zh-CN' })
    .mockResolvedValueOnce(['first', 'second'])
    .mockResolvedValueOnce(draft('first', path, '原文'))
    .mockResolvedValueOnce(file(path))
    .mockRejectedValueOnce(Error('locked'))
    .mockResolvedValueOnce(draft('second', 'D:/二.md', '原文'))
    .mockResolvedValueOnce(file('D:/二.md'))
    .mockRejectedValueOnce(Error('locked'))
  await s.load()
  expect(report).toHaveBeenCalledTimes(2)
  s.edit(s.tabs[1], '继续写')
  await s.flushDrafts()
  expect(calls('remove_draft')).toEqual([{ id: 'first' }, { id: 'second' }, { id: 'first' }])
  expect(calls('save_draft')).toEqual([expect.objectContaining({ id: 'second', text: '继续写' })])
  expect(calls('save_file')).toEqual([])
})

it('a failed settings write cannot block a newer snapshot after switching and reordering tabs', async () => {
  const s = make()
  const a = await s.open(path)
  const b = await s.open('D:/手稿/山景.md')
  const c = await s.open('D:/手稿/湖水.md')
  const stalled = pending<void>()
  s.initialized = true
  io.mockImplementationOnce(async () => {
    await stalled.promise
    throw Error('settings locked')
  })
  const oldWrite = s.remember(true).catch((e: Error) => e.message)
  await vi.advanceTimersByTimeAsync(1)
  s.reorder(c, 0)
  s.activate(a)
  const newWrite = s.remember(true)
  expect(calls('save_settings')).toHaveLength(1)
  stalled.release()
  expect(await oldWrite).toBe('settings locked')
  await newWrite
  await vi.advanceTimersByTimeAsync(1000)
  expect(calls('save_settings').map((args) => args?.settings)).toMatchObject([
    { active: c.path, opened: [a.path, b.path, c.path] },
    { active: a.path, opened: [c.path, a.path, b.path] },
  ])
})

it('the 80-tab restore cap keeps an early active document and its matching bookmark', async () => {
  const s = make()
  const active = await s.open(path)
  active.point = { top: 1, anchor: 2, head: 2, offset: 0, atStart: false }
  const others = Array.from({ length: 95 }, (_, i) => 'D:/手稿/' + i + '.md')
  s.defer(others)
  s.initialized = true
  await s.remember(true)
  expect(s.settings.opened).toEqual([path, ...others.slice(-79)])
  expect(s.settings.active).toBe(path)
  expect(s.settings.positions).toEqual([{ path, version: 'v1', point: active.point }])
  expect(calls('read_file_bytes')).toHaveLength(1)
  s.settings.rememberPosition = false
  await s.remember(true)
  expect(s.settings.positions).toEqual([])
})

it('long headings cannot send a split UTF-16 character or control byte to the native save picker', async () => {
  const s = make()
  for (const [heading, expected] of [
    ['雪'.repeat(79) + '🌲', '雪'.repeat(79)],
    ['雪'.repeat(78) + '🌲🌲', '雪'.repeat(78) + '🌲'],
    ['一\u0000二\t三\u001f四', '一二三四'],
  ]) {
    const tab = s.create('# ' + heading + '\n\n原始内容')
    io.mockResolvedValueOnce(null)
    expect(await s.save(tab)).toBe(false)
    expect(calls('pick_save').at(-1)?.name).toBe(expected + '.md')
    expect(tab.text).toBe('# ' + heading + '\n\n原始内容')
    expect(dirty(tab)).toBe(true)
  }
  expect(calls('save_file')).toHaveLength(0)
})

it('bad numeric settings and malformed bookmarks cannot poison valid legacy preferences', () => {
  const good = { path, version: 'v1', point: { top: 7, anchor: 0, head: 3, offset: 1, atStart: true } }
  const repaired = asSettings({
    fontSize: NaN,
    sideWidth: Infinity,
    width: -Infinity,
    lineHeight: NaN,
    theme: 'dark',
    positions: [
      good,
      null,
      { ...good, point: { ...good.point, head: 3.5 } },
      { ...good, point: { ...good.point, offset: -1 } },
    ],
    opened: [path, null, 1, {}, ''],
    rememberPosition: true,
    postUrl: 'https://example.org/upload?token=private',
    language: 'ja',
  })
  expect(repaired).toMatchObject({
    fontSize: 17,
    sideWidth: 242,
    width: 720,
    lineHeight: 1.85,
    theme: 'dark',
    opened: [path],
    positions: [good],
    rememberPosition: true,
    postUrl: '',
    language: 'ja',
  })
})

// @vitest-environment jsdom
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ChangeSet } from '@codemirror/state'
import { Stats } from '../src/stats'
import { analyze, processor, type Request, type Response } from '../src/analysis'
import type { Analysis } from '../src/document'

const requests: Request[] = []
const forgotten: string[] = []
const replies: (() => void)[] = []
let created = 0,
  ended = 0
class StatsWorker {
  onmessage!: (e: { data: Response }) => void
  documents = new Map<string, ReturnType<typeof processor>>()
  constructor() {
    created++
  }
  postMessage(data: Request | { forget: string }) {
    if ('forget' in data) {
      forgotten.push(data.forget)
      this.documents.delete(data.forget)
      return
    }
    requests.push(data)
    const run = this.documents.get(data.id) ?? processor()
    this.documents.set(data.id, run)
    const reply = run(data)
    replies.push(() => this.onmessage({ data: reply }))
  }
  terminate() {
    ended++
  }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', StatsWorker)
  requests.length = forgotten.length = replies.length = created = ended = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function note(
  id: string,
  text = ('# ' + id + '\n\n' + '我是正文 abc. '.repeat(20) + '\n\n').repeat(120),
) {
  return { id, revision: 0, text }
}

function create() {
  let active = note('A')
  let output: Analysis | undefined
  const stats = new Stats(
    () => active,
    (value) => {
      output = value
    },
    (err) => {
      throw err
    },
  )
  function select(t: ReturnType<typeof note>) {
    active = t
    stats.update(true)
  }
  function prepend(value: string) {
    const edits = ChangeSet.of({ from: 0, insert: value }, active.text.length)
    active.text = value + active.text
    active.revision++
    stats.update(false, edits)
  }
  function verify() {
    expect(stats.fresh).toBe(true)
    expect(output).toEqual(analyze(active.text))
  }
  return { select, prepend, verify, stats }
}
const receive = () => replies.shift()!()

it('keeps short edits local without extending the worker disposal deadline', () => {
  const { stats, select, verify } = create()
  const long = note('A'),
    short = note('b', '# Note\n\nabc')
  select(long)
  receive()
  select(short)
  verify()
  select(long)
  verify()
  expect(requests).toHaveLength(1)
  vi.advanceTimersByTime(40000)
  select(short)
  expect(ended).toBe(0)
  vi.advanceTimersByTime(5000)
  expect(ended).toBe(1)
  select(long)
  receive()
  expect(created).toBe(2)
  verify()
  stats.release()
  expect(ended).toBe(2)
})

it('sends one copy per tab and composes unsent edits against the right heading index', () => {
  const { stats, select, prepend, verify } = create()
  const a = note('A'),
    b = note('B')
  for (const t of [a, b, a, b, a, b]) {
    select(t)
    receive()
    verify()
    prepend('第一段\n')
    prepend('# ' + t.id + ' 新章节\n')
  }
  expect(requests.filter((x) => x.text !== undefined).map((x) => x.id)).toEqual(['A', 'B'])
  expect(requests.slice(2).map((x) => x.base)).toEqual([0, 0, 2, 2])
  expect(requests.slice(2).every((x) => x.edits?.length === 1)).toBe(true)
  stats.dispose()
})

it('ignores late results for closed documents and resyncs replaced text', () => {
  const { stats, select, verify } = create()
  const a = note('A'),
    b = note('B')
  select(a)
  select(b)
  stats.retain([b])
  receive()
  expect(stats.fresh).toBe(false)
  expect(forgotten).toEqual(['A'])
  receive()
  verify()
  b.text = '重载' + b.text
  b.revision++
  stats.update(true)
  receive()
  expect(requests.at(-1)?.text).toBe(b.text)
  verify()
  stats.dispose()
})

it('can return mid-request and apply an edit without a stale delta or an extra full send', () => {
  const { stats, select, prepend, verify } = create()
  const a = note('A'),
    b = note('B')
  select(a)
  receive()
  prepend('# 初始\n')
  vi.advanceTimersByTime(400)
  select(b)
  select(a)
  prepend('继续\n')
  receive()
  receive()
  verify()
  expect(requests.map((r) => [r.id, r.base])).toEqual([
    ['A', undefined],
    ['A', 0],
    ['A', 1],
  ])
  stats.dispose()
})

it('never rebuilds twice when a pending tab becomes active again before its reply', () => {
  const a = note('A')
  let current = a
  const update = vi.fn()
  const stats = new Stats(() => current, update, vi.fn())
  stats.update(true)
  current = note('B')
  stats.update(true)
  current = a
  stats.update(true)
  update.mockClear()
  receive()
  expect(requests).toHaveLength(1)
  expect(update).toHaveBeenCalledExactlyOnceWith(analyze(a.text))
  stats.dispose()
})

it('a full replacement by a much shorter note cannot pin a large worker document', () => {
  const { stats, select, verify } = create()
  const a = note('big', 'x'.repeat(2200000))
  select(a)
  receive()
  const small = note('small').text
  const change = ChangeSet.of({ from: 0, to: a.text.length, insert: small }, a.text.length)
  a.text = small
  a.revision++
  stats.update(false, change)
  select(note('B'))
  receive()
  expect(forgotten).toContain('big')
  select(a)
  receive()
  expect(requests.at(-1)?.text).toBe(small)
  verify()
  stats.dispose()
})

it('bounds inactive indexes by text size and recency, and drops data on idle', () => {
  const { stats, select, verify } = create()
  const big = note('big', 'x'.repeat(2100000))
  select(big)
  receive()
  for (const id of 'ABCDEF') {
    select(note(id))
    receive()
    verify()
  }
  expect(forgotten).toEqual(['big', 'A'])
  stats.release()
  expect(ended).toBe(1)
  select(note('C'))
  expect(requests.at(-1)?.text).toBeDefined()
  receive()
  verify()
  stats.dispose()
})

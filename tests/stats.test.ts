// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest'
import { Stats } from '../src/stats'
import { processor, type Request, type Response } from '../src/analysis'
class StatsWorker {
  static created = 0
  static resets = 0
  static ended = 0
  onmessage!: (e: { data: Response }) => void
  run = processor()
  constructor() {
    StatsWorker.created++
  }
  postMessage(data: Request | null) {
    if (!data) {
      StatsWorker.resets++
      this.run = processor()
      return
    }
    const reply = this.run(data)
    queueMicrotask(() => this.onmessage({ data: reply }))
  }
  terminate() {
    StatsWorker.ended++
  }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('releases previous article data, reuses the idle worker, and retires it on the original deadline', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', StatsWorker)
  const article = { id: 'a', revision: 0, text: '# One\n\n' + 'word '.repeat(5000) }
  const small = { id: 'b', revision: 0, text: '# Note\n\nabc' }
  let open = article
  const labels: string[] = []
  const service = new Stats(
    () => open,
    (a) => labels.push(a.headings[0]?.label || ''),
    (e) => {
      throw e
    },
  )
  service.update(true)
  await Promise.resolve()
  expect(labels.at(-1)).toBe('One')
  open = small
  service.update(true)
  service.update(true)
  expect(labels.at(-1)).toBe('Note')
  expect(StatsWorker.resets).toBe(1)
  open = article
  service.update(true)
  await Promise.resolve()
  expect(labels.at(-1)).toBe('One')
  expect(StatsWorker.created).toBe(1)
  vi.advanceTimersByTime(40000)
  open = small
  service.update(true)
  expect(StatsWorker.ended).toBe(0)
  vi.advanceTimersByTime(5000)
  expect(StatsWorker.ended).toBe(1)
  open = article
  service.update(true)
  await Promise.resolve()
  expect(StatsWorker.created).toBe(2)
  expect(labels.at(-1)).toBe('One')
  service.release()
  expect(StatsWorker.ended).toBe(2)
})

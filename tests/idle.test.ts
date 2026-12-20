// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { IdleController } from '../src/idle'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
it('never drops working state for a transient focus change', async () => {
  let active = false
  const env = {
    active: () => active,
    hidden: () => false,
    release: vi.fn(),
    target: vi.fn(async () => {}),
  }
  const controller = new IdleController(env)
  controller.refresh()
  vi.advanceTimersByTime(40000)
  active = true
  controller.refresh()
  await vi.advanceTimersByTimeAsync(8000)
  expect(env.release).not.toHaveBeenCalled()
  expect(env.target).not.toHaveBeenCalled()
})
it('serializes memory targets and releases idle resources even on platforms without the native API', async () => {
  let hidden = true
  const applied: boolean[] = []
  const env = {
    active: () => true,
    hidden: () => hidden,
    release: vi.fn(),
    target: async (low: boolean) => {
      applied.push(low)
      if (low) throw Error('runtime unavailable')
    },
  }
  const controller = new IdleController(env)
  controller.refresh()
  await vi.advanceTimersByTimeAsync(2100)
  hidden = false
  controller.refresh()
  await controller.settle()
  expect(applied).toEqual([true, false])
  expect(env.release).toHaveBeenCalledOnce()
})

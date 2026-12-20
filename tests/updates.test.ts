// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { interval, UpdateController, type UpdateStatus } from '../src/updates'
import { asSettings } from '../src/document'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
})
afterEach(() => vi.useRealTimers())

function fixture(last = 0) {
  const host = {
    lastCheck: () => last,
    remember: vi.fn(),
    check: vi.fn(async (_download: boolean): Promise<UpdateStatus> => ({ state: 'current' })),
    install: vi.fn(async () => {}),
  }
  const updates = new UpdateController(host)
  return { updates, ...host }
}

it('enables updates for legacy settings, preserves opt-out and rejects non-boolean values', () => {
  expect(asSettings({}).autoUpdate).toBe(true)
  expect(asSettings({ autoUpdate: false }).autoUpdate).toBe(false)
  expect(asSettings({ autoUpdate: 'no' }).autoUpdate).toBe(true)
})
it('delays network on launch, checks at six-hour intervals, and stops when disabled', async () => {
  const { updates, check } = fixture()
  updates.configure(true)
  await vi.advanceTimersByTimeAsync(29999)
  expect(check).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(check).toHaveBeenCalledWith(true)
  updates.configure(true)
  await vi.advanceTimersByTimeAsync(interval - 1)
  expect(check).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(check).toHaveBeenCalledTimes(2)
  updates.configure(false)
  await vi.advanceTimersByTimeAsync(interval * 2)
  expect(check).toHaveBeenCalledTimes(2)
})
it('respects recent checks over restarts, recovers from sleep and coalesces focus events', async () => {
  const { updates, check } = fixture(Date.now() - 60000)
  updates.configure(true)
  await vi.advanceTimersByTimeAsync(30000)
  expect(check).not.toHaveBeenCalled()
  vi.setSystemTime(new Date(Date.now() + interval))
  updates.wake()
  updates.wake()
  expect(check).toHaveBeenCalledTimes(1)
})
it('recovers on the next check after an offline launch or a bad clock', async () => {
  const { updates, check } = fixture(Date.now() + interval * 10)
  check.mockRejectedValueOnce('offline')
  updates.configure(true)
  await vi.advanceTimersByTimeAsync(30000)
  expect(updates.status.state).toBe('failed')
  await vi.advanceTimersByTimeAsync(interval)
  expect(updates.status.state).toBe('current')
})
it('stages until a successful quit and installs at most once', async () => {
  const { updates, check, install } = fixture()
  updates.configure(true)
  check.mockResolvedValue({ state: 'ready', version: '3.0.0' })
  await updates.check()
  expect(install).not.toHaveBeenCalled()
  await updates.afterQuit()
  await updates.afterQuit()
  expect(install).toHaveBeenCalledTimes(1)
})
it('does not turn portable downloads into installed copies', async () => {
  const { updates, check, install } = fixture()
  check.mockResolvedValue({ state: 'manual', version: '2.0.0' })
  updates.configure(true)
  await updates.check()
  await updates.afterQuit()
  expect(install).not.toHaveBeenCalled()
})
it('allows a manual check without enabling automatic download', async () => {
  const { updates, check, install } = fixture()
  check.mockResolvedValueOnce({ state: 'available', version: '2.0.0' })
  await updates.check()
  expect(check).toHaveBeenCalledWith(false)
  check.mockResolvedValueOnce({ state: 'ready', version: '2.0.0' })
  await updates.check(true)
  await updates.afterQuit()
  expect(install).toHaveBeenCalledTimes(1)
})
it('opting out during or after download cancels pending installation', async () => {
  for (const pending of [true, false]) {
    const { updates, check, install } = fixture()
    check.mockResolvedValueOnce({ state: 'ready', version: '2.0.0' })
    updates.configure(true)
    const task = updates.check()
    if (!pending) await task
    updates.configure(false)
    await task
    await updates.afterQuit()
    expect(install).not.toHaveBeenCalled()
  }
})
it('quitting during a network check does not wait or arm a late install', async () => {
  const { updates, check, install } = fixture()
  updates.configure(true)
  check.mockResolvedValueOnce({ state: 'ready', version: '2.0.0' })
  const task = updates.check()
  await updates.afterQuit()
  await task
  await vi.advanceTimersByTimeAsync(interval)
  expect(install).not.toHaveBeenCalled()
  expect(check).toHaveBeenCalledTimes(1)
})

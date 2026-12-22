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
    restore: vi.fn(async (): Promise<UpdateStatus | null> => null),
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
it('a normal quit never installs, even after a successful automatic download', async () => {
  const { updates, check, install } = fixture()
  check.mockResolvedValue({ state: 'ready', version: '2.0.0' })
  updates.configure(true)
  await vi.advanceTimersByTimeAsync(30000)
  expect(updates.status.state).toBe('ready')
  updates.stop()
  await vi.advanceTimersByTimeAsync(interval)
  expect(install).not.toHaveBeenCalled()
})
it('requires a fresh click after a cancelled save and deduplicates install attempts', async () => {
  const { updates, check, install } = fixture()
  updates.configure(true)
  check.mockResolvedValue({ state: 'ready', version: '3.0.0' })
  await updates.check()
  const prepare = vi.fn(async () => true)
  expect(await updates.install('2.0.0', prepare)).toBe(false)
  expect(prepare).not.toHaveBeenCalled()
  expect(await updates.install('3.0.0', async () => false)).toBe(false)
  expect(updates.status.state).toBe('ready')
  const click = updates.install('3.0.0', prepare)
  expect(install).not.toHaveBeenCalled()
  expect(await updates.install('3.0.0', prepare)).toBe(false)
  expect(await click).toBe(true)
  expect(prepare).toHaveBeenCalledTimes(1)
  expect(install).toHaveBeenCalledWith('3.0.0')
  expect(install).toHaveBeenCalledTimes(1)
})
it('does not apply an abandoned request when later leaving normally', async () => {
  const { updates, check, install } = fixture()
  check.mockResolvedValueOnce({ state: 'ready', version: '2.0.0' })
  await updates.check(true)
  await expect(
    updates.install('2.0.0', async () => {
      throw Error('save failed')
    }),
  ).rejects.toThrow('save failed')
  expect(updates.status.state).toBe('ready')
  expect(await updates.install('2.0.0', async () => false)).toBe(false)
  updates.stop()
  expect(install).not.toHaveBeenCalled()
})
it('reports installation failure without ending the session or changing the update preference', async () => {
  for (const enabled of [true, false]) {
    const { updates, check, install } = fixture()
    updates.configure(enabled)
    check.mockResolvedValue({ state: 'ready', version: '2.0.0' })
    await updates.check(true)
    install.mockRejectedValueOnce(Error('installer failed'))
    await expect(updates.install('2.0.0', async () => true)).rejects.toThrow('installer failed')
    expect(updates.status).toEqual({ state: 'failed' })
    await vi.advanceTimersByTimeAsync(30000)
    expect(check).toHaveBeenCalledTimes(enabled ? 2 : 1)
    expect(install).toHaveBeenCalledTimes(1)
    await updates.check(true)
    expect(await updates.install('2.0.0', async () => true)).toBe(true)
    expect(install).toHaveBeenCalledTimes(2)
  }
})
it('recovers a verified download offline without installing or downloading twice', async () => {
  const { updates, restore, install, check } = fixture(Date.now())
  const ready = { state: 'ready', version: '2.0.0' } as const
  restore.mockResolvedValueOnce(ready)
  updates.configure(true)
  await Promise.all([updates.restore(), updates.restore()])
  expect(restore).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(30000)
  expect(check).not.toHaveBeenCalled()
  expect(install).not.toHaveBeenCalled()
  check.mockRejectedValueOnce(Error('offline'))
  await vi.advanceTimersByTimeAsync(interval)
  expect(updates.status).toEqual(ready)
  expect(await updates.install('2.0.0', async () => true)).toBe(true)
  expect(install).toHaveBeenCalledWith('2.0.0')
})
it('ignores a late cache result after an ordinary quit', async () => {
  const { updates, restore, install } = fixture()
  restore.mockResolvedValueOnce({ state: 'ready', version: '2.0.0' })
  const pending = updates.restore()
  updates.stop()
  await pending
  expect(updates.status.state).toBe('idle')
  expect(install).not.toHaveBeenCalled()
})
it('does not turn portable downloads into installed copies', async () => {
  const { updates, check, install } = fixture()
  check.mockResolvedValue({ state: 'manual', version: '2.0.0' })
  updates.configure(true)
  await updates.check()
  const prepare = vi.fn(async () => true)
  expect(await updates.install('2.0.0', prepare)).toBe(false)
  expect(prepare).not.toHaveBeenCalled()
  expect(install).not.toHaveBeenCalled()
})
it('allows a manual check without enabling automatic download', async () => {
  const { updates, check, install } = fixture()
  check.mockResolvedValueOnce({ state: 'available', version: '2.0.0' })
  await updates.check()
  expect(check).toHaveBeenCalledWith(false)
  check.mockResolvedValueOnce({ state: 'ready', version: '2.0.0' })
  await updates.check(true)
  expect(await updates.install('2.0.0', async () => true)).toBe(true)
  expect(install).toHaveBeenCalledTimes(1)
})
it('opting out during or after download never installs', async () => {
  for (const pending of [true, false]) {
    const { updates, check, install } = fixture()
    check.mockResolvedValueOnce({ state: 'ready', version: '2.0.0' })
    updates.configure(true)
    const task = updates.check()
    if (!pending) await task
    updates.configure(false)
    await task
    updates.stop()
    expect(install).not.toHaveBeenCalled()
  }
})
it('quitting during a network check does not wait or arm a late install', async () => {
  const { updates, check, install } = fixture()
  updates.configure(true)
  check.mockResolvedValueOnce({ state: 'ready', version: '2.0.0' })
  const task = updates.check()
  updates.stop()
  await task
  await vi.advanceTimersByTimeAsync(interval)
  expect(install).not.toHaveBeenCalled()
  expect(check).toHaveBeenCalledTimes(1)
})

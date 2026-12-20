import { it, expect, vi, afterEach } from 'vitest'
import { imageBlob, ImagePool } from '../src/media'
import { setTimeout as pause } from 'node:timers/promises'

afterEach(() => {
  vi.restoreAllMocks()
})
it('validates the MIME line before creating local blob URLs', async () => {
  const blob = imageBlob(new TextEncoder().encode('image/png\n123\nxyz').buffer)
  expect(blob.type).toBe('image/png')
  expect(await blob.text()).toBe('123\nxyz')
  for (const invalid of ['text/html\n<html>', 'image/svg+xml\n<svg/>', 'image/jpeg\n', 'no delimiter']) {
    expect(() => imageBlob(new TextEncoder().encode(invalid).buffer)).toThrow()
  }
})

it('deduplicates visible URLs, never revokes a visible image, and respects the idle byte budget', async () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const reader = vi.fn(async () => new Blob(['12345']))
  const pool = new ImagePool(reader, 6, 1)
  const a = new AbortController(),
    b = new AbortController(),
    c = new AbortController()
  const [one, two, other] = await Promise.all([
    pool.get('note.md', 'one.png', a.signal),
    pool.get('note.md', 'one.png', b.signal),
    pool.get('note.md', 'two.png', c.signal),
  ])
  expect(one).toBe(two)
  expect(reader).toHaveBeenCalledTimes(2)
  a.abort()
  c.abort()
  expect(revoke).not.toHaveBeenCalled()
  b.abort()
  expect(revoke).toHaveBeenCalledWith(one)
  expect(revoke).not.toHaveBeenCalledWith(other)
  pool.clear()
  expect(revoke).toHaveBeenCalledWith(other)
  expect(revoke).toHaveBeenCalledTimes(2)
})

it('bounds IPC requests and cancels queued images from a previous viewport', async () => {
  let active = 0,
    peak = 0
  const create = vi.spyOn(URL, 'createObjectURL')
  const reader = vi.fn(async () => {
    peak = Math.max(peak, ++active)
    await pause(15)
    active--
    return new Blob(['pixels'])
  })
  const pool = new ImagePool(reader)
  const controllers = Array.from({ length: 12 }, () => new AbortController())
  const sources = controllers.map(({ signal }, i) => pool.get('page.md', i + '.png', signal))
  controllers[0].abort()
  for (const ac of controllers.slice(3)) ac.abort()
  const urls = await Promise.all(sources)
  expect(urls[0]).toBe('')
  expect(urls.filter(Boolean)).toHaveLength(2)
  expect(peak).toBe(2)
  expect(create).toHaveBeenCalledTimes(2)
  expect(reader).toHaveBeenCalledTimes(3)
  for (const ac of controllers) ac.abort()
  pool.clear()
})

it('clearing a tab releases active images and drops late replies and queued requests', async () => {
  const signal = new AbortController().signal
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const create = vi.spyOn(URL, 'createObjectURL')
  const read = vi.fn(async () => new Blob(['preview']))
  const pool = new ImagePool(read, 1024, 4, 1)
  const current = await pool.acquire('', 'https://example.com/a.png', signal)
  await pause(0) // Let the reader release its one slot.
  pool.clear()
  expect(revoke).not.toHaveBeenCalled()
  const pending = pool.acquire('', 'https://example.com/b.png', signal)
  const queued = pool.acquire('', 'https://example.com/c.png', signal)
  pool.clear(true)
  expect(await Promise.all([pending, queued])).toEqual(['', ''])
  expect(read).toHaveBeenCalledTimes(2)
  expect(create).toHaveBeenCalledTimes(1)
  expect(revoke).toHaveBeenCalledWith(current)
})

it('does not request remote or oversized sources, and failed reads do not poison the cache', async () => {
  const io = vi.fn(async () => new Blob(['png'])).mockRejectedValueOnce(Error('missing'))
  const pool = new ImagePool(io)
  const ac = new AbortController()
  for (const src of [
    '',
    'file:///a.png',
    '//foo.com/a.png',
    'https://foo.com',
    '/root/file',
    'data:image/png;base64,abc',
    'a'.repeat(4097),
  ]) {
    expect(await pool.get('doc.md', src, ac.signal)).toBe('')
  }
  expect(io).not.toHaveBeenCalled()
  expect(await pool.get('doc.md', 'a.png', ac.signal)).toBe('')
  expect(await pool.get('doc.md', 'a.png', ac.signal)).toMatch(/^blob:/)
  ac.abort()
  pool.clear()
})

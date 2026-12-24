import { t as tr } from './i18n'
import { browser, call, desktop } from './host'

const formats = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
])

export function imageBlob(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer)
  const split = bytes.subarray(0, 32).indexOf(10)
  if (split <= 0 || split === bytes.length - 1) throw Error(tr('图片数据不完整'))
  const mime = new TextDecoder().decode(bytes.subarray(0, split))
  if (!formats.has(mime)) throw Error(tr('不支持的图片类型'))
  return new Blob([bytes.subarray(split + 1)], { type: mime })
}

export function local(src: string) {
  return !!src && src.length <= 4096 && !/^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(src)
}
async function read(path: string, src: string) {
  if (desktop) return imageBlob(await call<ArrayBuffer>('read_image_bytes', { path, src }))
  if (browser) {
    const image = await browser.image(src)
    if (!image) throw Error(tr('图片无法读取'))
    return image
  }
  const data = await call<string>('read_image', { path, src })
  if (!data?.startsWith('data:image/')) throw Error(tr('图片无法读取'))
  return (await fetch(data)).blob()
}

// Export always re-reads the file from disk, independently of the preview
// cache and its lifetime. Embedded HTML needs data URLs, not a blob handle.
export const exportImage = (path: string | null, src: string) =>
  path && local(src) ? call<string>('read_image', { path, src }) : Promise.resolve('')

interface Preview {
  key: string
  path: string
  src: string
  users: number
  used: number
  bytes: number
  status: 'pending' | 'loading' | 'ready' | 'expired'
  url?: string
  settled: Promise<string>
  resolve: (url: string) => void
}

export class ImagePool {
  private items = new Map<string, Preview>()
  private queue: Preview[] = []
  private busy = 0
  private seq = 0
  constructor(
    private reader: (path: string, src: string, active: () => boolean) => Promise<Blob> = read,
    private byteLimit = 6 * 1024 * 1024,
    private entryLimit = 12,
    private parallel = 2,
  ) {}
  private retire(item: Preview) {
    if (item.status === 'expired') return
    item.status = 'expired'
    if (this.items.get(item.key) === item) this.items.delete(item.key)
    if (item.url) {
      URL.revokeObjectURL(item.url)
      item.url = undefined
    }
    item.resolve('')
  }
  private trim() {
    const unused = [...this.items.values()]
      .filter((item) => !item.users && item.status === 'ready')
      .sort((a, b) => b.used - a.used)
    let used = 0
    for (const [i, item] of unused.entries()) {
      if (i >= this.entryLimit || used + item.bytes > this.byteLimit) this.retire(item)
      else used += item.bytes
    }
  }
  forget(path: string, src: string) {
    const item = this.items.get(JSON.stringify([path, src]))
    if (item) this.retire(item)
  }
  clear(all = false) {
    for (const item of this.items.values()) if (all || !item.users) this.retire(item)
    this.queue = this.queue.filter((item) => item.status === 'pending')
  }
  private pump() {
    while (this.busy < this.parallel && this.queue.length) {
      const entry = this.queue.shift()!
      if (entry.status !== 'pending') continue
      entry.status = 'loading'
      this.busy++
      void this.reader(entry.path, entry.src, () => entry.status === 'loading' && entry.users > 0)
        .then((blob) => {
          if (entry.status === 'expired' || !entry.users) {
            this.retire(entry)
            return
          }
          entry.url = URL.createObjectURL(blob)
          entry.bytes = blob.size
          entry.status = 'ready'
          entry.resolve(entry.url)
        })
        .catch(() => this.retire(entry))
        .finally(() => {
          this.busy--
          this.pump()
        })
    }
  }
  async get(path: string | null, src: string, signal: AbortSignal) {
    if (signal.aborted) return ''
    if (src.startsWith('data:')) {
      if (
        (!desktop && !browser) ||
        src.length > 22369688 ||
        !/^data:image\/(?:png|jpeg|webp|gif|avif|bmp);base64,/.test(src)
      )
        return ''
      const valid = await call<boolean>('validate_image_data', { dataUrl: src })
      return valid && !signal.aborted ? src : ''
    }
    if (!path || !local(src)) return ''
    return this.acquire(path, src, signal)
  }
  async acquire(path: string, src: string, signal: AbortSignal) {
    if (signal.aborted) return ''
    const key = JSON.stringify([path, src])
    let entry = this.items.get(key)
    if (!entry) {
      let resolve!: (url: string) => void
      const settled = new Promise<string>((cb) => {
        resolve = cb
      })
      entry = { path, src, key, settled, resolve, users: 0, used: 0, bytes: 0, status: 'pending' }
      this.items.set(key, entry)
      this.queue.push(entry)
    }
    const resource = entry
    entry.users++
    entry.used = ++this.seq
    signal.addEventListener(
      'abort',
      () => {
        resource.users--
        if (resource.users) return
        if (resource.status === 'ready') this.trim()
        else this.retire(resource)
      },
      { once: true },
    )
    this.pump()
    const url = await entry.settled
    return signal.aborted ? '' : url
  }
}

import { StorageFailure, parseMarkdown, type Notebook } from './storage'
import { draftId } from '../../src/buffers'
const limit = 16 * 1024 * 1024
export function picker(accept: string, multiple = false) {
  return new Promise<File[]>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.onchange = () => resolve(Array.from(input.files ?? []))
    input.oncancel = () => resolve([])
    input.click()
  })
}
export async function importFiles(db: Notebook, files: File[]) {
  if (!files.length) return []
  if (
    files.length > 80 ||
    files.some((f) => f.size > limit) ||
    files.reduce((sum, f) => sum + f.size, 0) > 4 * limit
  )
    throw new StorageFailure('size')
  return db.import(
    await Promise.all(
      files.map(async (file) => {
        if (!/\.(md|markdown|mdown|mkdn?|mdx|txt)$/i.test(file.name)) throw new StorageFailure('invalid')
        return { name: file.name, ...parseMarkdown(new Uint8Array(await file.arrayBuffer())) }
      }),
    ),
  )
}
export function download(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  return name
}
export function asDataURL(file: Blob) {
  if (file.size > limit) throw new StorageFailure('size')
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
export function raster(data: string) {
  if (data.length > 22369688) throw new StorageFailure('size')
  const match =
    /^data:(?:image\/(png|jpeg|webp|gif|avif)|application\/octet-stream)?;base64,([a-z0-9+/]+={0,2})$/i.exec(
      data,
    )
  if (!match) throw new StorageFailure('image')
  let bytes: string
  try {
    bytes = atob(match[2])
  } catch {
    throw new StorageFailure('image')
  }
  // Some WebKit file pickers give WebP files an empty MIME type.
  const ext = bytes.startsWith('\x89PNG\r\n\x1a\n')
    ? 'png'
    : bytes.startsWith('\xff\xd8\xff')
      ? 'jpeg'
      : bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP'
        ? 'webp'
        : /^GIF8[79]a/.test(bytes)
          ? 'gif'
          : bytes.slice(4, 12) === 'ftypavif'
            ? 'avif'
            : null
  if (!ext || (match[1] && match[1].toLowerCase() !== ext) || bytes.length > limit)
    throw new StorageFailure('image')
  const buffer = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i)
  return { src: 'assets/' + draftId() + '.' + ext, blob: new Blob([buffer], { type: 'image/' + ext }) }
}
export async function asset(db: Notebook, src: string) {
  if (src === 'assets/lake.webp') {
    const response = await fetch('/lake.webp', { credentials: 'omit' })
    if (!response.ok) throw new StorageFailure('missing')
    return response.blob()
  }
  if (!/^assets\/[0-9a-f-]+\.(png|jpeg|webp|gif|avif)$/.test(src)) return
  return db.image(src)
}
export interface Bundle {
  name: string
  text: string
  jobId: string
  assets: { src: string; name: string }[]
}
export async function bundle(db: Notebook, request: Bundle, signal: AbortSignal) {
  const { zipSync, strToU8 } = await import('fflate')
  const entries: Record<string, Uint8Array> = Object.create(null)
  entries['document.md'] = strToU8(request.text)
  let size = entries['document.md'].length
  for (const { src, name } of request.assets) {
    if (signal.aborted) return null
    const file = await asset(db, src)
    if (!file || !/^image-\d+\.(png|jpeg|webp|gif|avif)$/.test(name)) throw new StorageFailure('missing')
    size += file.size
    if (size > 64 * 1024 * 1024) throw new StorageFailure('size')
    entries['assets/' + name] = new Uint8Array(await file.arrayBuffer())
  }
  if (signal.aborted) return null
  return download(
    request.name,
    new Blob([new Uint8Array(zipSync(entries, { level: 0 }))], { type: 'application/zip' }),
  )
}

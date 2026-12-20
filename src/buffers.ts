import { t as tr } from './i18n'
import type { DocFile } from './document'

// The binary transport keeps a large manuscript out of JSON escaping and
// avoids an extra UTF-16 JSON string in the JS heap. Only the first LF
// separates metadata from body; leading BOMs inside the body are meaningful.
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
export const binaryWriteThreshold = 1024 * 1024
const maxDocumentBytes = 32 * 1024 * 1024
let encoder: TextEncoder | undefined
// Retain just two numbers, never the document text or an oversized buffer.
let sizeHint: { units: number; bytes: number } | undefined

export function decodeFile(bytes: ArrayBuffer): DocFile {
  const view = new Uint8Array(bytes)
  const stop = view.indexOf(10)
  if (stop < 1 || stop > 512 * 1024) throw Error(tr('文稿信息不完整'))
  const info = JSON.parse(decoder.decode(view.subarray(0, stop)))
  if (
    !info ||
    typeof info.version !== 'string' ||
    typeof info.path !== 'string' ||
    typeof info.bom !== 'boolean' ||
    typeof info.modified !== 'number' ||
    !['LF', 'CR', 'CRLF'].includes(info.eol)
  )
    throw Error(tr('文稿信息不完整'))
  const text = decoder.decode(view.subarray(stop + 1))
  if (text.length >= binaryWriteThreshold)
    sizeHint = { units: text.length, bytes: view.length - stop - 1 }
  return { ...info, text }
}

export type WriteRequest = { text: string } & Record<string, unknown>

export function encodeWrite({ text, ...metadata }: WriteRequest): Uint8Array | undefined {
  const tooLarge = () =>
    Error('id' in metadata ? tr('草稿超过 32 MiB 上限') : tr('文档超过 32 MiB 上限'))
  if (text.length > maxDocumentBytes) throw tooLarge()
  // TextEncoder silently replaces lone UTF-16 surrogates with U+FFFD.
  // Leave malformed text to the existing JSON path, which rejects it.
  const valid = (text as string & { isWellFormed?: () => boolean }).isWellFormed
  if (valid ? !valid.call(text) : /[\ud800-\udfff]/u.test(text)) return
  const header = JSON.stringify(metadata) + '\n'
  if (header.length * 3 > 128 * 1024) return
  encoder ??= new TextEncoder()
  const units = header.length + text.length
  let bytes: Uint8Array | undefined
  // Most edits change very few bytes. Start near the last measured size
  // instead of reserving three bytes for every character in a large file.
  if (sizeHint && typeof encoder.encodeInto === 'function') {
    const delta = Math.abs(units - sizeHint.units)
    if (delta < Math.max(4096, units / 8)) {
      const spare = Math.max(4096, Math.ceil(units / 64))
      const capacity = Math.min(units * 3, sizeHint.bytes + delta * 3 + spare)
      const frame = new Uint8Array(capacity)
      const head = encoder.encodeInto(header, frame)
      const body = encoder.encodeInto(text, frame.subarray(head.written))
      if (head.read === header.length && body.read === text.length)
        bytes = frame.subarray(0, head.written + body.written)
    }
  }
  // Switching scripts or pasting a long passage can invalidate the hint.
  // Never submit a partial frame, even if the character count stayed equal.
  bytes ??= encoder.encode(header + text)
  if (bytes.length > maxDocumentBytes && bytes.length - encoder.encode(header).length > maxDocumentBytes)
    throw tooLarge()
  sizeHint = { units, bytes: bytes.length }
  return bytes
}

export function draftId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // WKWebView versions on older Intel Macs can lack randomUUID().
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}

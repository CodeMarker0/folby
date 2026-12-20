import { DiagramError, renderDiagram, sanitizeDiagram, type DiagramTheme } from '../diagrams'
import { t } from '../i18n'
import type { Token } from 'markdown-it'

// The renderer limits each graph. A document needs separate bounds because
// every occurrence is serialized again into a self-contained data URI.
const MAX_BYTES = 32 * 1024 * 1024
const MAX_UNIQUE = 48
const MAX_OCCURRENCES = 256
const TIMEOUT_MS = 30000

type Asset = { uri: string; alt: string }
type Result = Asset | 'failed' | 'limit'

export function checkCancellation(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException(t('导出已取消'), 'AbortError')
}

// Only locally rendered diagrams enter here. Markdown image URLs go through
// the raster-only reader in index.ts and cannot select this conversion path.
function encodeDiagram(svg: string) {
  // Rebuild from the geometry allowlist even on a renderer cache hit.
  const bytes = new TextEncoder().encode(sanitizeDiagram(svg))
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 16384) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)))
  }
  return 'data:image/svg+xml;base64,' + btoa(chunks.join(''))
}

export async function prepareDiagrams(
  fences: Token[],
  options: {
    theme: DiagramTheme
    availableBytes: number
    signal?: AbortSignal
    onProgress?: (current: number, total: number) => void
  },
  warnings: string[],
) {
  const assets = new Map<Token, Asset>()
  if (!fences.length) return assets
  const controller = new AbortController()
  const stop = () => controller.abort()
  const timeout = setTimeout(stop, TIMEOUT_MS)
  options.signal?.addEventListener('abort', stop, { once: true })
  const rendered = new Map<string, Result>()
  let remaining = Math.min(options.availableBytes, MAX_BYTES)
  let failed = 0
  let limited = 0
  let unavailable = false
  try {
    for (const [index, fence] of fences.entries()) {
      options.onProgress?.(index, fences.length)
      checkCancellation(options.signal)
      if (assets.size >= MAX_OCCURRENCES || remaining <= 0 || controller.signal.aborted) {
        limited++
        continue
      }
      const source = fence.content.replace(/\n$/, '')
      let result = rendered.get(source)
      if (!result) {
        if (unavailable) {
          failed++
          continue
        }
        if (rendered.size >= MAX_UNIQUE) {
          limited++
          continue
        }
        try {
          const svg = await renderDiagram(source, { theme: options.theme, signal: controller.signal })
          const title = /^[ \t]*accTitle[ \t]*:[ \t]*(.{1,256})$/im.exec(source)?.[1]?.trim()
          const uri = encodeDiagram(svg)
          // Do not retain a converted graph that can no longer fit in the
          // article. The remaining budget only shrinks across occurrences.
          result = uri.length > remaining ? 'limit' : { uri, alt: title || t('Mermaid 图表') }
        } catch (error) {
          checkCancellation(options.signal)
          const reason = error instanceof DiagramError ? error.code : ''
          unavailable = reason === 'unavailable'
          result =
            controller.signal.aborted || reason === 'limit' || reason === 'timeout' ? 'limit' : 'failed'
        }
        rendered.set(source, result)
      }
      if (result === 'failed') failed++
      else if (result === 'limit' || result.uri.length > remaining) limited++
      else {
        remaining -= result.uri.length
        assets.set(fence, result)
      }
    }
    options.onProgress?.(fences.length, fences.length)
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', stop)
  }
  if (failed) warnings.push(t('有 {count} 张 Mermaid 图表无法绘制，已保留源码', { count: failed }))
  if (limited) warnings.push(t('有 {count} 张 Mermaid 图表超出导出限制，已保留源码', { count: limited }))
  return assets
}

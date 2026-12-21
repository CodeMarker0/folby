import { checkSource, DiagramError, type DiagramFailure, type DiagramTheme } from './limits'
import { sanitizeDiagram } from './sanitize'
export { DiagramError, isDiagramLanguage, limits, type DiagramTheme } from './limits'
export { sanitizeDiagram } from './sanitize'

export interface DiagramOptions {
  theme?: DiagramTheme
  signal?: AbortSignal
}
interface Ticket {
  source: string
  key: string
  theme: DiagramTheme
  resolve: (svg: string) => void
  reject: (error: Error) => void
  signal?: AbortSignal
  abort: () => void
}

const timeoutMs = 6000
const maxCacheBytes = 3 * 1024 * 1024
const cache = new Map<string, string>()
const queue: Ticket[] = []
let active: Ticket | undefined
let worker: Worker | undefined
let timer: number | undefined
let cacheBytes = 0
let completed = 0

function remember(key: string, svg: string) {
  const add = (key.length + svg.length) * 2
  if (add > maxCacheBytes) return
  while (cache.size >= 16 || cacheBytes + add > maxCacheBytes) {
    const [old, value] = cache.entries().next().value!
    cache.delete(old)
    cacheBytes -= 2 * (old.length + value.length)
  }
  cache.set(key, svg)
  cacheBytes += add
}

function shutdown() {
  clearTimeout(timer)
  worker?.terminate()
  worker = undefined
  completed = 0
}

function finish(ticket: Ticket, result: string | Error) {
  clearTimeout(timer)
  ticket.signal?.removeEventListener('abort', ticket.abort)
  active = undefined
  if (typeof result === 'string') ticket.resolve(result)
  else ticket.reject(result)
  queueMicrotask(next)
}

function next() {
  if (active) return
  clearTimeout(timer)
  const ticket = queue.shift()
  if (!ticket) {
    if (worker) timer = window.setTimeout(shutdown, 20000)
    return
  }
  active = ticket
  const hit = cache.get(ticket.key)
  if (hit) {
    cache.delete(ticket.key)
    cache.set(ticket.key, hit)
    finish(ticket, hit)
    return
  }
  const fail = (reason: DiagramFailure) => {
    if (active !== ticket) return
    shutdown()
    finish(ticket, new DiagramError(reason))
  }
  try {
    worker ??= new Worker(new URL('./renderer.worker.ts', import.meta.url), {
      type: 'module',
      name: 'folby-mermaid',
    })
    worker.onerror = (event) => {
      event.preventDefault()
      fail('unavailable')
    }
    worker.onmessageerror = () => fail('unavailable')
    worker.onmessage = (event) => {
      if (active !== ticket) return
      const { svg, error } = event.data
      if (typeof svg !== 'string') {
        // A normal syntax diagnostic leaves the renderer healthy. Do not
        // start a new worker for every unfinished fence in an export.
        if (error === 'syntax' || error === 'unsupported') {
          if (++completed >= 32) shutdown()
          finish(ticket, new DiagramError(error))
        } else fail(error || 'unavailable')
        return
      }
      try {
        const result = sanitizeDiagram(svg)
        remember(ticket.key, result)
        if (++completed >= 32) shutdown()
        finish(ticket, result)
      } catch (error) {
        fail(error instanceof DiagramError ? error.code : 'unsafe')
      }
    }
    timer = window.setTimeout(() => fail('timeout'), timeoutMs)
    worker.postMessage({ source: ticket.source, theme: ticket.theme })
  } catch {
    fail('unavailable')
  }
}

// The worker has exactly one active render. Removing the last consumer
// terminates synchronous layout work, rather than hiding its eventual result.
export function renderDiagram(source: string, options: DiagramOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const { signal, theme = 'light' } = options
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    checkSource(source)
    const key = theme + '\n' + source
    const hit = cache.get(key)
    if (hit) {
      cache.delete(key)
      cache.set(key, hit)
      resolve(hit)
      return
    }
    if (queue.length >= 48) throw new DiagramError('limit')
    const ticket: Ticket = {
      source,
      key,
      theme,
      signal,
      resolve,
      reject,
      abort() {
        const error = new DOMException('Aborted', 'AbortError')
        if (active === ticket) {
          shutdown()
          finish(ticket, error)
        } else {
          const i = queue.indexOf(ticket)
          if (i >= 0) queue.splice(i, 1)
          reject(error)
        }
      },
    }
    signal?.addEventListener('abort', ticket.abort, { once: true })
    queue.push(ticket)
    next()
  })
}

export function clearDiagramCache() {
  for (const item of queue.splice(0)) {
    item.signal?.removeEventListener('abort', item.abort)
    item.reject(new DOMException('Aborted', 'AbortError'))
  }
  if (active) active.abort()
  shutdown()
  cache.clear()
  cacheBytes = 0
}

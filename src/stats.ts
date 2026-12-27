import { t as tr } from './i18n'
import type { ChangeSet } from '@codemirror/state'
import { analyze, type Edit, type Request, type Response } from './analysis'
import type { Analysis } from './document'

type Source = { id: string; revision: number; text: string }
type Frame = {
  id: string
  base: number
  revision: number
  length: number
  baseLength: number
  queued?: ChangeSet
  result?: Analysis
}

// Reserve a small budget for inactive analyses. A single active document
// can be larger and is discarded as soon as it leaves the foreground.
const spareBytes = 4 * 1024 * 1024
const spareTabs = 4

export class Stats {
  private worker?: Worker
  private frames = new Map<string, Frame>()
  private waiting?: Frame
  private requested = false
  private timer = 0
  private disposeTimer = 0
  private start = 0
  private identity = ''
  private lastVersion = -1
  constructor(
    private current: () => Source | undefined,
    private callback: (value: Analysis) => void,
    private problem: (e: unknown) => void,
  ) {}

  private clear() {
    clearTimeout(this.disposeTimer)
    this.worker?.terminate()
    this.worker = undefined
    this.waiting = undefined
    this.requested = false
    this.frames.clear()
  }

  private forget(id: string) {
    if (this.frames.delete(id)) this.worker?.postMessage({ forget: id })
  }

  retain(open: readonly Source[]) {
    for (const id of this.frames.keys()) if (!open.some((tab) => tab.id === id)) this.forget(id)
  }

  private trim(active: string) {
    let remaining = spareBytes,
      slots = spareTabs
    for (const frame of [...this.frames.values()].reverse()) {
      if (frame.id === active) continue
      const cost = (frame.baseLength + frame.length) * 2 + (frame.result?.headings.length ?? 0) * 256
      if (!slots || cost > remaining) this.forget(frame.id)
      else {
        remaining -= cost
        slots--
      }
    }
  }

  private deliver(response: Response) {
    const frame = this.waiting
    this.waiting = undefined
    const t = this.current()
    if (t && frame && this.frames.get(response.id) === frame) {
      if ('reset' in response) {
        this.forget(response.id)
        if (response.id === t.id) this.requested = true
      } else {
        const { stats, delta } = response
        if (delta) {
          // The previous reply for this document is the delta base, even
          // if the user switched tabs before the worker finished.
          const prior = frame.result!.headings
          const { prefix, remove, chars, lines } = delta
          if (prefix === prior.length && !stats.headings.length) stats.headings = prior
          else {
            const tail = prior.slice(prefix + remove)
            stats.headings = prior
              .slice(0, prefix)
              .concat(
                stats.headings,
                chars || lines
                  ? tail.map((h) => ({ ...h, pos: h.pos + chars, line: h.line + lines }))
                  : tail,
              )
          }
        }
        frame.result = stats
        if (response.id === t.id && response.version === t.revision) {
          this.lastVersion = t.revision
          this.requested = false
          this.callback(stats)
        }
        if (response.id !== t.id) this.trim(t.id)
      }
    }
    if (this.requested) this.send()
  }

  private send() {
    this.start = 0
    clearTimeout(this.timer)
    const t = this.current()
    this.requested = false
    if (!t) return
    if (t.text.length < 16000) {
      this.forget(t.id)
      this.callback(analyze(t.text))
      this.lastVersion = t.revision
      return
    }
    let frame = this.frames.get(t.id)
    if (frame?.result && frame.base === t.revision && this.waiting !== frame) {
      this.frames.delete(t.id)
      this.frames.set(t.id, frame)
      this.lastVersion = t.revision
      this.callback(frame.result)
      return
    }
    if (this.waiting) {
      this.requested = true
      return
    }
    if (!this.worker) {
      const worker = new Worker(new URL('./stats.worker.ts', import.meta.url), {
        type: 'module',
      })
      this.worker = worker
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if (this.worker === worker) this.deliver(data)
      }
      worker.onerror = (e) => {
        if (this.worker !== worker) return
        this.clear()
        this.problem(e.message || tr('无法更新大纲和字数'))
      }
    }
    const request: Request = { id: t.id, version: t.revision }
    if (frame?.queued && frame.revision === t.revision && frame.queued.newLength === t.text.length) {
      const edits: Edit[] = []
      frame.queued.iterChanges((from, to, _a, _b, insert) =>
        edits.push({ from, to, insert: insert.toString() }),
      )
      request.base = frame.base
      request.edits = edits
    } else {
      request.text = t.text
    }
    frame = {
      id: t.id,
      base: t.revision,
      revision: t.revision,
      length: t.text.length,
      baseLength: t.text.length,
      result: frame?.result,
    }
    this.frames.delete(t.id)
    this.frames.set(t.id, frame)
    this.waiting = frame
    this.worker.postMessage(request)
    clearTimeout(this.disposeTimer)
    this.disposeTimer = window.setTimeout(() => this.clear(), 45000)
  }

  update(immediate = false, changes?: ChangeSet) {
    const t = this.current()
    if (!t) return
    clearTimeout(this.timer)
    const frame = this.frames.get(t.id)
    if (t.id !== this.identity) {
      this.identity = t.id
      this.lastVersion = -1
      this.requested = false
      this.start = 0
      this.trim(t.id)
      if (
        t.text.length >= 16000 &&
        (!frame?.result || frame.base !== t.revision || this.waiting === frame)
      )
        this.callback(analyze(''))
    }
    if (frame && t.revision !== frame.revision) {
      if (
        changes &&
        frame.revision === t.revision - 1 &&
        frame.length === changes.length &&
        changes.newLength === t.text.length
      ) {
        frame.queued = frame.queued ? frame.queued.compose(changes) : changes
        frame.revision = t.revision
        frame.length = changes.newLength
      } else this.forget(t.id)
    }
    if (immediate) return this.send()
    const now = performance.now()
    if (!this.start) this.start = now
    const delay = Math.max(0, Math.min(t.text.length < 16000 ? 160 : 300, 900 - (now - this.start)))
    this.timer = window.setTimeout(() => this.send(), delay)
  }

  get fresh() {
    const t = this.current()
    return !!t && this.identity === t.id && this.lastVersion === t.revision
  }
  release() {
    const current = this.current()
    if (!current || (!this.waiting && !this.requested && !this.frames.get(current.id)?.queued))
      this.clear()
    else this.retain([current])
  }
  dispose() {
    clearTimeout(this.timer)
    this.start = 0
    this.clear()
  }
}

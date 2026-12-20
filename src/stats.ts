import { t as tr } from './i18n'
import type { ChangeSet } from '@codemirror/state'
import { analyze, type Edit, type Request, type Response } from './analysis'
import type { Analysis } from './document'

type Source = { id: string; revision: number; text: string }
export class Stats {
  private worker?: Worker
  private parked = false
  private queued?: ChangeSet
  private sent?: { id: string; version: number }
  private waiting = false
  private requested = false
  private timer = 0
  private disposeTimer = 0
  private start = 0
  private identity = ''
  private lastVersion = -1
  private lastHeadings: Analysis['headings'] = []
  constructor(
    private current: () => Source,
    private callback: (value: Analysis) => void,
    private problem: (e: unknown) => void,
  ) {}
  private clear() {
    clearTimeout(this.disposeTimer)
    this.worker?.terminate()
    this.worker = undefined
    this.parked = false
    this.waiting = false
    this.sent = undefined
    this.queued = undefined
    this.lastHeadings = []
  }
  private deliver(response: Response) {
    this.waiting = false
    const t = this.current()
    if ('reset' in response) {
      this.sent = undefined
      this.queued = undefined
      this.requested = true
    } else {
      // Deltas are relative to the last worker response, including a frame
      // which became stale while the user kept typing.
      const { stats, delta } = response
      if (delta) {
        const { prefix, remove, chars, lines } = delta
        const tail = this.lastHeadings.slice(prefix + remove)
        const before = this.lastHeadings.slice(0, prefix)
        stats.headings = before.concat(
          stats.headings,
          chars || lines ? tail.map((h) => ({ ...h, pos: h.pos + chars, line: h.line + lines })) : tail,
        )
      }
      this.lastHeadings = stats.headings
      if (response.id === t.id && response.version === t.revision) {
        this.lastVersion = t.revision
        this.callback(stats)
      }
    }
    if (this.requested) this.send()
  }
  private send() {
    this.start = 0
    this.requested = true
    if (this.waiting) return
    const t = this.current()
    this.requested = false
    clearTimeout(this.timer)
    if (t.text.length < 16000) {
      // A short note between chapters should release the previous article,
      // without repeatedly creating and tearing down a whole JS runtime.
      // Keep the existing idle deadline, never extend it on short edits.
      if (this.worker && !this.parked) {
        this.worker.postMessage(null)
        this.parked = true
      }
      this.sent = undefined
      this.queued = undefined
      this.lastHeadings = []
      this.callback(analyze(t.text))
      this.lastVersion = t.revision
      return
    }
    if (!this.worker) {
      this.worker = new Worker(new URL('./stats.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = ({ data }: MessageEvent<Response>) => this.deliver(data)
      this.worker.onerror = (e) => {
        this.clear()
        this.problem(e.message || tr('无法更新大纲和字数'))
      }
    }
    const request: Request = { id: t.id, version: t.revision }
    if (this.sent?.id === t.id && this.queued && this.queued.newLength === t.text.length) {
      const edits: Edit[] = []
      this.queued.iterChanges((from, to, _a, _b, insert) =>
        edits.push({ from, to, insert: insert.toString() }),
      )
      request.base = this.sent.version
      request.edits = edits
    } else request.text = t.text
    this.sent = { id: t.id, version: t.revision }
    this.queued = undefined
    this.waiting = true
    this.parked = false
    this.worker.postMessage(request)
    clearTimeout(this.disposeTimer)
    this.disposeTimer = window.setTimeout(() => this.clear(), 45000)
  }
  update(immediate = false, changes?: ChangeSet) {
    const t = this.current()
    clearTimeout(this.timer)
    if (t.id !== this.identity) {
      this.identity = t.id
      this.lastVersion = -1
      this.requested = false
      this.start = 0
      this.queued = undefined
      this.sent = undefined
      if (t.text.length >= 16000) this.callback(analyze(''))
    }
    if (changes && this.sent?.id === t.id && (this.queued || this.sent.version === t.revision - 1)) {
      if (!this.queued) this.queued = changes
      else if (this.queued.newLength === changes.length) this.queued = this.queued.compose(changes)
      else {
        this.queued = undefined
        this.sent = undefined
      }
    } else if (!changes) {
      this.queued = undefined
      this.sent = undefined
    }
    if (immediate) {
      this.send()
      return
    }
    const now = performance.now()
    if (!this.start) this.start = now
    // A maximum wait keeps counters current even during continuous typing.
    const delay = Math.max(0, Math.min(t.text.length < 16000 ? 160 : 300, 900 - (now - this.start)))
    this.timer = window.setTimeout(() => this.send(), delay)
  }
  get fresh() {
    return this.identity === this.current().id && this.lastVersion === this.current().revision
  }
  release() {
    if (!this.waiting && !this.requested && !this.queued) this.clear()
  }
  dispose() {
    clearTimeout(this.timer)
    this.clear()
  }
}

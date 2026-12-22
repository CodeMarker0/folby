export type UpdateStatus =
  | { state: 'idle' | 'checking' | 'current' | 'failed' }
  | { state: 'available' | 'manual' | 'ready'; version: string }

export const interval = 6 * 60 * 60 * 1000
const startupDelay = 30_000

interface UpdateHost {
  check: (download: boolean) => Promise<UpdateStatus>
  restore: () => Promise<UpdateStatus | null>
  install: (version: string) => Promise<void>
  lastCheck: () => number
  remember: (time: number) => void
}

export class UpdateController {
  status: UpdateStatus = { state: 'idle' }
  private enabled = false
  private timer?: number
  private due = Infinity
  private generation = 0
  private running = false
  private restoring?: Promise<void>
  private observers = new Set<() => void>()

  constructor(private host: UpdateHost) {}

  observe(render: () => void) {
    this.observers.add(render)
    render()
    return () => this.observers.delete(render)
  }

  private set(value: UpdateStatus) {
    this.status = value
    for (const render of this.observers) render()
  }

  restore() {
    if (this.running || this.status.state !== 'idle') return
    const generation = this.generation
    this.restoring ??= this.host
      .restore()
      .then((pending) => {
        if (generation === this.generation && pending?.state === 'ready') this.set(pending)
      })
      .catch(() => {})
      .finally(() => {
        this.restoring = undefined
      })
    return this.restoring
  }

  configure(enabled: boolean) {
    if (enabled === this.enabled) return
    this.enabled = enabled
    this.generation++
    clearTimeout(this.timer)
    this.due = Infinity
    if (!enabled) {
      if (this.status.state !== 'ready') this.set({ state: 'idle' })
      return
    }
    const last = this.host.lastCheck()
    const delay = last + interval - Date.now()
    this.schedule(Number.isFinite(delay) && delay > 0 && delay <= interval ? delay : startupDelay)
  }

  private schedule(delay: number) {
    clearTimeout(this.timer)
    if (!this.enabled) return
    this.due = Date.now() + delay
    this.timer = window.setTimeout(() => this.wake(), delay)
  }

  wake() {
    if (!this.enabled || this.running) return
    const remaining = this.due - Date.now()
    if (remaining > 0 && remaining <= interval) this.schedule(remaining)
    else void this.check()
  }

  async check(download = this.enabled) {
    if (this.running) return
    const generation = this.generation
    if (this.restoring) await this.restoring
    if (this.running || generation !== this.generation) return
    this.running = true
    const previous = this.status
    this.set({ state: 'checking' })
    try {
      const result = await this.host.check(download)
      if (generation !== this.generation) return
      this.host.remember(result.state === 'current' || result.state === 'ready' ? Date.now() : 0)
      this.set(result)
    } catch {
      if (generation === this.generation)
        this.set(previous.state === 'ready' ? previous : { state: 'failed' })
    } finally {
      this.running = false
      if (generation === this.generation) this.schedule(interval)
      else if (this.enabled) this.schedule(startupDelay)
    }
  }

  stop() {
    this.generation++
    this.enabled = false
    clearTimeout(this.timer)
    this.set({ state: 'idle' })
  }

  async install(version: string, prepare: () => Promise<boolean>) {
    const ready = this.status
    if (this.running || ready.state !== 'ready' || ready.version !== version) return false
    this.running = true
    try {
      // Never carry an installation request across a cancelled save or a later close.
      if (!(await prepare()) || this.status !== ready) return false
      const enabled = this.enabled
      this.stop()
      try {
        await this.host.install(version)
      } catch (error) {
        this.configure(enabled)
        this.set({ state: 'failed' })
        throw error
      }
      return true
    } finally {
      this.running = false
      if (this.enabled) this.wake()
    }
  }
}

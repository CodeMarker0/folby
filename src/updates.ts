export type UpdateStatus =
  | { state: 'idle' | 'checking' | 'current' | 'failed' }
  | { state: 'available' | 'manual' | 'ready'; version: string }

export const interval = 6 * 60 * 60 * 1000
const startupDelay = 30_000

interface UpdateHost {
  check: (download: boolean) => Promise<UpdateStatus>
  install: () => Promise<void>
  lastCheck: () => number
  remember: (time: number) => void
}

// Only a successful, normal quit can consume a staged download. A cancelled
// close, lost network or a timer reaching its deadline cannot restart Folby.
export class UpdateController {
  status: UpdateStatus = { state: 'idle' }
  private enabled = false
  private timer?: number
  private due = Infinity
  private generation = 0
  private running = false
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

  configure(enabled: boolean) {
    if (enabled === this.enabled) return
    this.enabled = enabled
    this.generation++
    clearTimeout(this.timer)
    this.due = Infinity
    if (!enabled) {
      this.set({ state: 'idle' })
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
    this.running = true
    const generation = this.generation
    const previous = this.status
    this.set({ state: 'checking' })
    try {
      const result = await this.host.check(download)
      if (generation !== this.generation) return
      // Downloads are private to this session. A fresh launch should check
      // again if the previous session exited before installation completed.
      if (result.state === 'current') this.host.remember(Date.now())
      else this.host.remember(0)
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

  async afterQuit() {
    this.generation++
    this.enabled = false
    clearTimeout(this.timer)
    if (this.status.state !== 'ready') return
    this.set({ state: 'idle' })
    await this.host.install()
  }
}

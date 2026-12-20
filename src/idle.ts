export interface IdleEnv {
  active: () => boolean
  hidden: () => boolean
  release: () => void
  target: (idle: boolean) => Promise<void>
}

// Minimize promptly, but don't evict caches for brief focus changes such
// as opening a save dialog or looking up a reference in a browser.
export class IdleController {
  private idle = false
  private timer?: number
  private scheduled = Promise.resolve()
  constructor(private env: IdleEnv) {}
  refresh() {
    clearTimeout(this.timer)
    if (this.env.active() && !this.env.hidden()) {
      this.set(false)
      return
    }
    this.timer = window.setTimeout(
      () => {
        if (this.env.active() && !this.env.hidden()) return
        this.env.release()
        this.set(true)
      },
      this.env.hidden() ? 2000 : 45000,
    )
  }
  private set(value: boolean) {
    if (value === this.idle) return
    this.idle = value
    this.scheduled = this.scheduled.then(() => this.env.target(value)).catch(() => {})
  }
  settle() {
    return this.scheduled
  }
}

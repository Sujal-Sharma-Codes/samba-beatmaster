/**
 * One timer that belongs to ONE message. Starting it again cancels the previous timeout first, so an earlier timeout can never
 * dismiss a newer message; `cancel()` (for unmounting) leaves nothing pending. Each message uses its own OwnedTimer, so two
 * messages never interfere with each other. Timer functions are injectable for tests.
 */
import type { Timers } from './notices'

const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: h => clearTimeout(h as ReturnType<typeof setTimeout>) }

export class OwnedTimer {
  private handle: unknown = null
  constructor(private readonly timers: Timers = realTimers) {}
  /** (Re)start: only the most recent call's timeout will ever run. */
  start(fn: () => void, ms: number) {
    this.cancel()
    const h = this.timers.set(() => { if (this.handle === h) { this.handle = null; fn() } }, ms)
    this.handle = h
  }
  cancel() { if (this.handle != null) { this.timers.clear(this.handle); this.handle = null } }
  get pending() { return this.handle != null }
}

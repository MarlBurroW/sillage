import type { Logger } from '../logging/logger.js'
import { settlesWithin, STOP_WAIT_MS, type Lifecycle } from './registry.js'

export interface PeriodicTaskOptions {
  /** The loop's label: an escaped rejection is logged as `<name> failed`, with the name as `task`, as each loop's own `detach` did. */
  name: string
  everyMs: number
  /**
   * One pass. It logs its own failures, as each loop did, with its own words and level. `signal`
   * aborts once the task stops: a pass going through rows ends at the next one, and one about to
   * launch sessions does not launch them into a stopping daemon.
   */
  run: (signal: AbortSignal) => Promise<void> | void
  /**
   * The first pass: inside `start` (`'start'`, for loops that catch up on what the previous
   * process left), one period later (`'period'`, the default), or after this many milliseconds.
   */
  first?: 'start' | 'period' | number
  /** The owning service's: a rejection that escapes a pass, and a pass still running when the stop gives up on it, are logged there. */
  logger: Logger
  /** Bounds the wait in `stop`; tests shorten it. */
  stopWaitMs?: number
}

/**
 * The skeleton nine services each wrote by hand: an unreferenced interval, a busy flag, a pass
 * asked for during another that runs once after it, `detach` for what escapes. And what none did:
 * `stop` waits for the pass in progress, and nothing runs after it.
 *
 * Passes never overlap. A timer tick during a pass is skipped, as before; `kick` during one asks
 * for one more right after it, however many kicks came. Before `start`, `tick` and `kick` still
 * run a pass: tests drive services without starting them.
 */
export class PeriodicTask implements Lifecycle {
  readonly name: string
  private timer: NodeJS.Timeout | null = null
  private firstTimer: NodeJS.Timeout | null = null
  private busy = false
  private again = false
  private stopped = false
  private current: Promise<void> | null = null
  private readonly aborts = new AbortController()

  constructor(private readonly options: PeriodicTaskOptions) {
    this.name = options.name
  }

  /** Whether the timer runs: started and not stopped. */
  get started(): boolean {
    return this.timer !== null
  }

  start(): void {
    if (this.timer || this.stopped) return
    const { everyMs, first = 'period' } = this.options
    this.timer = setInterval(() => this.fire(), everyMs)
    this.timer.unref()
    if (first === 'start') this.fire()
    else if (typeof first === 'number') {
      this.firstTimer = setTimeout(() => { this.firstTimer = null; this.fire() }, first)
      this.firstTimer.unref()
    }
  }

  /**
   * A pass now, unless one is running or the task stopped: then it resolves at once, as the
   * loops' own ticks returned. `run` stands in for the task's pass this once (a test's clock).
   */
  tick(run: PeriodicTaskOptions['run'] = this.options.run): Promise<void> {
    if (this.busy || this.stopped) return Promise.resolve()
    // Set before the pass starts: a pass that asks for another synchronously (a delivery queued
    // from inside one) must find it busy.
    this.busy = true
    const pass = this.pass(run)
    // A pass that threw before its first await has already ended.
    if (this.busy) this.current = pass
    return pass
  }

  /** A pass now, or once right after the one running: for callers that just changed what a pass reads. */
  kick(): void {
    if (this.stopped) return
    if (this.busy) {
      this.again = true
      return
    }
    this.fire()
  }

  /** Clears the timers, aborts the pass's signal and waits for it, `STOP_WAIT_MS` at most. Final: nothing runs afterwards. */
  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    if (this.firstTimer) clearTimeout(this.firstTimer)
    this.timer = null
    this.firstTimer = null
    this.aborts.abort()
    const running = this.current
    if (!running) return
    if (!await settlesWithin(running, this.options.stopWaitMs ?? STOP_WAIT_MS)) {
      this.options.logger.warn({ task: this.name }, 'periodic pass still running at shutdown, not waited for')
    }
  }

  private fire(): void {
    // `detach`'s line, under the owning service's subsystem rather than `daemon`.
    this.tick().catch((err: unknown) => this.options.logger.error({ err, task: this.name }, `${this.name} failed`))
  }

  private async pass(run: PeriodicTaskOptions['run']): Promise<void> {
    try {
      await run(this.aborts.signal)
    } finally {
      this.busy = false
      this.current = null
      if (this.again) {
        this.again = false
        // Not from inside this pass's stack, as the loops did.
        if (!this.stopped) setImmediate(() => this.fire())
      }
    }
  }
}

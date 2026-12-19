import type { Logger } from '../logging/logger.js'

/**
 * How long a stop waits for work in progress (a periodic pass, a background batch). A pass may be
 * waiting on GitHub, a webhook receiver or a check script that runs for minutes: past this, the
 * shutdown goes on to the sessions rather than spend its deadline (12 s, `main.ts`) on one loop,
 * and the work ends as it did before stops waited at all, against a closing database.
 */
export const STOP_WAIT_MS = 2_000

/**
 * A part of the daemon that runs once started and ends at shutdown: a periodic loop, a service
 * holding processes or connections, the HTTP server itself. Nothing of the kind starts in a
 * constructor any more, so building the services (and every test that builds one) leaves nothing
 * running until `start`. Each logs through the logger it was built with.
 */
export interface Lifecycle {
  /** Names the step in the shutdown log and in the steps `stop` reports as failed. */
  readonly name: string
  /** Called once, in registration order. Absent for what only has to be stopped (a pool of CLIs, the database). */
  start?(): void
  stop(): Promise<void> | void
}

/**
 * Entries start in the order they were registered and stop in reverse, so what is registered
 * after something may use it at both ends. Each stop runs on its own step: one that throws used to
 * skip the rest, leaving CLIs unstopped and the database open.
 *
 * Neither `start` nor `stop` waits on a clock of its own: the shutdown deadline in `main.ts` bounds
 * the whole stop, and what can wait long inside a stop bounds itself (`PeriodicTask`, the browsers).
 */
export class LifecycleRegistry {
  /** One slot per `add`, several entries for `together`. */
  private readonly slots: Lifecycle[][] = []
  private readonly names = new Set<string>()
  /** Entries whose stop has begun and not ended. */
  private readonly stopping = new Set<string>()

  /** Logs the steps that fail, by name. */
  constructor(private readonly logger: Logger) {}

  add(entry: Lifecycle): this {
    return this.together([entry])
  }

  /**
   * Entries that start in this order and stop at the same time, each in its own step: one slow to
   * stop must not hold the others to the deadline. Their stops are called in this order, so what
   * each does before its first wait (clearing a timer, refusing new work) happens in this order.
   */
  together(entries: Lifecycle[]): this {
    for (const { name } of entries) {
      // Failed steps are reported by name: two entries with one would read as one.
      if (this.names.has(name)) throw new Error(`lifecycle entry registered twice: ${name}`)
      this.names.add(name)
    }
    this.slots.push([...entries])
    return this
  }

  /** Every entry's name in start order, entries stopping together grouped (tests compare it with the intended order). */
  order(): string[][] {
    return this.slots.map((slot) => slot.map((entry) => entry.name))
  }

  /** A start that throws is a boot failure: it propagates, as it did when `main.ts` called each start by hand. */
  start(): void {
    for (const slot of this.slots) {
      for (const entry of slot) entry.start?.()
    }
  }

  /** Stops in reverse registration order. Returns the steps that failed, already logged; `failed` collects across registries. */
  async stop(failed: string[] = []): Promise<string[]> {
    for (const slot of [...this.slots].reverse()) {
      await Promise.all(slot.map(async (entry) => {
        this.stopping.add(entry.name)
        await stopStep(this.logger, failed, entry.name, () => entry.stop())
        this.stopping.delete(entry.name)
      }))
    }
    return failed
  }

  /**
   * The entries still stopping, in the order they began. The shutdown deadline (`main.ts`) names
   * them: without it, a stop that never ends leaves only "did not finish in time" in the log.
   */
  unfinished(): string[] {
    return [...this.stopping]
  }
}

/**
 * One shutdown step: a failure is logged and named in `failed`, never thrown, so the next step
 * still runs. Each step logs its end and how long it took, so a slow stop shows where its time went.
 */
export async function stopStep(log: Logger, failed: string[], name: string, run: () => unknown): Promise<void> {
  const started = performance.now()
  const ms = () => Math.round(performance.now() - started)
  try {
    await run()
    log.info({ step: name, ms: ms() }, 'shutdown step done')
  } catch (err) {
    failed.push(name)
    log.error({ err, step: name, ms: ms() }, 'shutdown step failed')
  }
}

/**
 * Whether `promise` settles within `ms`, rejected or not. The timer does not outlive the answer.
 * It holds the process while it waits: a shutdown waiting on work nothing else keeps alive would
 * otherwise end mid-way, before the database closes.
 */
export async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
  })
  try {
    return await Promise.race([promise.then(() => true, () => true), late])
  } finally {
    clearTimeout(timer)
  }
}

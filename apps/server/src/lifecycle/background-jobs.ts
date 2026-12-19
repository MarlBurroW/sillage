import type { FastifyBaseLogger } from 'fastify'
import { settlesWithin, STOP_WAIT_MS, type Lifecycle } from './registry.js'

/**
 * Work started once after boot that runs until it is done: reading years of journals for the
 * consumption history, backfills over every conversation. They used to run until `sqlite.close()`
 * cut them off mid-pass. Each job takes the signal and checks it between batches, so a stop leaves
 * the batch it was in finished and the rest for the next start (each job resumes from what it
 * wrote, or starts over harmlessly).
 */
export class BackgroundJobs implements Lifecycle {
  readonly name = 'background'
  private readonly aborts = new AbortController()
  private readonly running = new Set<Promise<unknown>>()
  private log: FastifyBaseLogger | null = null

  start(log: FastifyBaseLogger): void {
    this.log = log
  }

  /** Starts `job` now. It handles its own outcome, as its caller did with `void …catch`; a stopped daemon starts nothing. */
  run(job: (signal: AbortSignal) => Promise<unknown>): void {
    if (this.aborts.signal.aborted) return
    const running: Promise<void> = job(this.aborts.signal)
      .then(() => undefined, (err: unknown) => { this.log?.warn({ err }, 'background job failed') })
      .finally(() => { this.running.delete(running) })
    this.running.add(running)
  }

  /** Aborts every job and waits for the batches they are in, `STOP_WAIT_MS` at most. */
  async stop(): Promise<void> {
    this.aborts.abort()
    if (this.running.size === 0) return
    if (!await settlesWithin(Promise.allSettled([...this.running]), STOP_WAIT_MS)) {
      this.log?.warn({ jobs: this.running.size }, 'background jobs still running at shutdown, not waited for')
    }
  }
}

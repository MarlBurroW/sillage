import { Cron } from 'croner'
import { settlesWithin, STOP_WAIT_MS } from '../lifecycle/registry.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'

export interface ScheduledJob {
  /** Kebab-case identifier used unchanged in logs. */
  name: string
  /** Five-field cron expression interpreted in the server timezone. */
  schedule: string
  run: () => void | Promise<unknown>
}

/** Periodic server jobs. Housekeeping used to run only when `main` started, effectively never on instances staying up for weeks. Use cron rather than intervals: twenty-four-hour intervals shift with deployments and eventually run during active work. */
export class Scheduler {
  private readonly jobs = new Map<string, ScheduledJob>()
  private readonly armed = new Map<string, Cron>()
  /** Runs in progress, for `stop` to wait for: they write to the database that closes after it. */
  private readonly running = new Set<Promise<void>>()
  /** Jobs are declared before it starts, and a reschedule before then has nothing to rearm. */
  private started = false

  constructor(private readonly log: Logger = subsystemLogger('scheduler')) {}

  register(job: ScheduledJob): void {
    if (this.jobs.has(job.name)) throw new Error(`Tâche planifiée en double : ${job.name}`)
    this.jobs.set(job.name, job)
  }

  start(): void {
    this.started = true
    for (const job of this.jobs.values()) this.arm(job)
    this.log.info({ jobs: [...this.jobs.keys()] }, 'scheduled jobs started')
  }

  /** Changes job schedules without restarting. Croner cannot reschedule active jobs, so stop and rearm them. Current runs finish; only the next schedule changes. */
  reschedule(name: string, schedule: string): void {
    const job = this.jobs.get(name)
    if (!job) throw new Error(`Tâche planifiée inconnue : ${name}`)
    if (job.schedule === schedule) return

    job.schedule = schedule
    this.armed.get(name)?.stop()
    this.armed.delete(name)
    // Not started yet: `start` will use the new expression, so nothing needs rearming.
    if (this.started) {
      this.arm(job)
      this.log.info({ job: name, schedule }, 'scheduled job rescheduled')
    }
  }

  /** Disarms every job and waits for a run in progress, `STOP_WAIT_MS` at most (the nightly storage pass ends early with storage's own stop). */
  async stop(): Promise<void> {
    for (const cron of this.armed.values()) cron.stop()
    this.armed.clear()
    if (this.running.size === 0) return
    if (!await settlesWithin(Promise.allSettled([...this.running]), STOP_WAIT_MS)) {
      this.log.warn({ jobs: this.running.size }, 'scheduled job still running at shutdown, not waited for')
    }
  }

  private arm(job: ScheduledJob): void {
    const cron = new Cron(
      job.schedule,
      {
        name: job.name,
        // Never overlap jobs with themselves: all write to the same SQLite database,
        // which has only one writer.
        protect: (busy) =>
          this.log.warn(
            { job: job.name, since: busy.currentRun() },
            'scheduled job still running, this run skipped',
          ),
        // Pending jobs must not keep processes alive during shutdown.
        unref: true,
      },
      () => {
        const run = this.run(job).finally(() => this.running.delete(run))
        this.running.add(run)
        return run
      },
    )
    this.armed.set(job.name, cron)
  }

  private async run(job: ScheduledJob): Promise<void> {
    const startedAt = Date.now()
    try {
      await job.run()
      this.log.debug({ job: job.name, ms: Date.now() - startedAt }, 'scheduled job finished')
    } catch (err) {
      // Catch here so failing jobs affect neither the process nor other jobs.
      this.log.error({ job: job.name, err }, 'scheduled job failed')
    }
  }
}

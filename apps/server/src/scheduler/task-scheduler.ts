import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, notInArray } from 'drizzle-orm'
import {
  agentRequests,
  automationDeliveries,
  conversations,
  projects,
  scheduledRuns,
  scheduledTasks,
  type AutomationDeliveryRow,
  type ScheduledRunRow,
  type ScheduledTaskRow,
} from '@sillage/db'
import { NOTIFICATIONS_PATH, conversationPath, nextScheduleRun, parseAgentConfig, schedulePath, tryParseAgentConfig, type ScheduleCheckResultDto, type ScheduleRunTrigger } from '@sillage/protocol'
import type { AgentRegistry } from '../agents/registry.js'
import { createConversation } from '../conversations/create.js'
import { UnreadableRow } from '../conversations/stored-config.js'
import type { AppEvents } from '../events/app-events.js'
import type { EventLog } from '../events/event-log.js'
import type { AppContext } from '../context.js'
import { conflict, notFound } from '../errors.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { buildWebhookPrompt } from '../automations/prompt.js'
import { eventOf, setDeliveryOutcome } from '../automations/webhooks.js'
import { launchRefusal } from '../sessions/agent-requests.js'
import { checkStateDir, firstLine, runCheck, ScriptRuns, type CheckContext } from './check.js'
import { readCadence, taskDirectory } from './tasks.js'
import { detach } from '../detach.js'
import { PeriodicTask } from '../lifecycle/periodic-task.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import { scheduleChange } from './schedule-change.js'
import { NotificationContentError, type Notifications } from '../notifications/dispatcher.js'
import { NoticeContentError, noticeLinks, noticeRunButtons, readNoticeFiles } from '../notifications/notice-content.js'
import { parseCheckNotice } from './check-notice.js'
import { conversationWorking, restingRunVerdict } from '../conversations/run-verdict.js'

/** Executes scheduled tasks by opening fresh project sessions with task prompts and monitoring completion or maximum duration. Sweep database state in `next_run_at` rather than arm per-task `Cron` instances like housekeeping `Scheduler`: route/MCP creation, edits and pauses apply on the next sweep without rearming, and runs missed during downtime remain visible after restart. */

const TICK_MS = 5000

/** Previous run summary copied into the next prompt. */
const SUMMARY_MAX_CHARS = 2000

export class TaskScheduler {
  /** Tasks currently launching runs. CLI startup takes seconds, during which 'run now' must not create duplicates. */
  private readonly firing = new Set<string>()
  /** One sweep at a time; a wake requested during one runs another right after it. */
  private readonly loop: PeriodicTask
  /** Check scripts, which run outside the sweeps and end with the scheduler. */
  private readonly scripts: ScriptRuns

  constructor(
    private readonly ctx: AppContext,
    private readonly sessions: SessionManager,
    private readonly events: AppEvents,
    private readonly registry: AgentRegistry,
    private readonly log: EventLog,
    /** Announces a task that starts failing; absent in tests that do not care. */
    private readonly notifications?: Notifications,
    private readonly logger: Logger = subsystemLogger('tasks'),
  ) {
    this.loop = new PeriodicTask({ name: 'scheduled task pass', everyMs: TICK_MS, run: (signal) => this.sweep(Date.now(), signal), logger })
    this.scripts = new ScriptRuns(logger)
  }

  start(): void {
    // Restart-interrupted checks can never finish: the previous process ended their scripts as it
    // stopped (or died with them). Leaving them running would block tasks forever.
    this.ctx.db
      .update(scheduledRuns)
      .set({ status: 'failed', finishedAt: Date.now(), error: 'Interrupted by a Sillage restart during the check.' })
      .where(eq(scheduledRuns.status, 'checking'))
      .run()
    this.loop.start()
  }

  /**
   * Waits for the sweep in progress and ends the check scripts running, both bounded
   * (`PeriodicTask`, `ScriptRuns`); none starts afterwards. Their runs stay `checking`, which the
   * next start marks interrupted.
   */
  async stop(): Promise<void> {
    await Promise.all([this.loop.stop(), this.scripts.stop()])
  }

  /** One sweep at `now`, unless one is running. */
  tick(now = Date.now()): Promise<void> {
    return this.loop.tick((signal) => this.sweep(now, signal))
  }

  private async sweep(now: number, signal: AbortSignal): Promise<void> {
    try {
      // Handle active runs first: completed runs release capacity for waiting work
      // within the same sweep.
      await this.settleRuns(now)
      // A stopping daemon launches no run: the next start finds them due.
      if (signal.aborted) return
      await this.fireDue(now, signal)
      if (signal.aborted) return
      await this.drainWebhooks()
    } catch (err) {
      this.logger.error({ err }, 'scheduled task sweep failed')
    }
  }

  /** Immediate sweep so accepted webhooks need not wait five seconds. During a sweep, request another immediately afterward. */
  kick(): void {
    this.loop.kick()
  }

  /** A form's check script tried without launching anything (`trigger: 'test'`); like the real ones, the scheduler's stop ends it. */
  testCheck(script: string, context: CheckContext): Promise<ScheduleCheckResultDto> {
    return this.scripts.run((signal) => runCheck(script, context, { signal }))
  }

  /** Whether sessions run, launch or already have queued calls. */
  isBusy(taskId: string): boolean {
    if (this.firing.has(taskId) || this.openRun(taskId)) return true
    return Boolean(this.ctx.db
      .select({ id: automationDeliveries.id })
      .from(automationDeliveries)
      .where(and(eq(automationDeliveries.taskId, taskId), eq(automationDeliveries.verdict, 'queued')))
      .get())
  }

  /** 'Run now' leaves the next scheduled run unchanged: a trial rather than a cadence change. Checks also run unless explicitly skipped, enabling full task testing including scripts. */
  async runNow(taskId: string, options: { skipCheck?: boolean } = {}): Promise<ScheduledRunRow> {
    const task = this.ctx.db.select().from(scheduledTasks).where(eq(scheduledTasks.id, taskId)).get()
    if (!task) throw notFound('schedule_not_found', 'Scheduled task not found.')
    if (readCadence(task.cadence).kind === 'webhook') {
      throw conflict('automation_needs_delivery', 'A webhook automation runs from a received call: replay one from its log.')
    }
    if (this.firing.has(task.id) || this.openRun(task.id)) {
      throw conflict('schedule_already_running', 'A run of this task is still in progress.')
    }
    const now = Date.now()
    const run = task.checkScript && !options.skipCheck ? this.startChecked(task, 'manual', now, now) : await this.fire(task, 'manual', now, now)
    // A person's trial shows in the task's row everywhere. Runs on the schedule are left out: each
    // one would make every tab reread its schedules, and their sessions announce themselves.
    this.events.listsChanged(scheduleChange(task))
    return run
  }

  // --- Scheduled runs ------------------------------------------------------------

  private async fireDue(now: number, signal: AbortSignal): Promise<void> {
    const due = this.ctx.db
      .select({ task: scheduledTasks })
      .from(scheduledTasks)
      // Left join: a personal task has no project, and nothing to archive.
      .leftJoin(projects, eq(projects.id, scheduledTasks.projectId))
      .where(
        and(
          eq(scheduledTasks.enabled, true),
          isNotNull(scheduledTasks.nextRunAt),
          lte(scheduledTasks.nextRunAt, now),
          // Archived projects do no work: tasks await their return.
          isNull(projects.archivedAt),
        ),
      )
      .all()

    for (const { task } of due) {
      // Launching one can take seconds: a stop meanwhile leaves the rest due for the next start.
      if (signal.aborted) return
      if (!tryParseAgentConfig(task.config)) {
        this.passOver(task, now)
        continue
      }
      if (this.firing.has(task.id)) continue
      const scheduledFor = task.nextRunAt ?? now

      if (this.openRun(task.id)) {
        // `wait` leaves tasks due until a sweep finds capacity.
        // One-shot tasks always wait; skipping would lose them.
        if (task.overlapPolicy === 'wait' || readCadence(task.cadence).kind === 'once') continue
        this.ctx.db
          .insert(scheduledRuns)
          .values({
            id: randomUUID(),
            taskId: task.id,
            conversationId: null,
            trigger: 'schedule',
            status: 'skipped',
            scheduledFor,
            startedAt: now,
            finishedAt: now,
            error: 'The previous run was still active.',
            summary: null,
          })
          .run()
        this.advance(task, now)
        continue
      }

      if (task.checkScript) {
        // Do not await scripts, which may take minutes: sweeps also handle
        // other tasks and webhook calls.
        this.startChecked(task, 'schedule', scheduledFor, now)
        continue
      }
      await this.fire(task, 'schedule', scheduledFor, now)
    }
  }

  // --- Pre-turn checks -----------------------------------------------------------

  /** Starts runs for tasks with checks. Create `checking` rows immediately so history shows activity and duplicate runs cannot overlap. Script execution and session startup proceed without awaiting. */
  private startChecked(
    task: ScheduledTaskRow,
    trigger: 'schedule' | 'manual',
    scheduledFor: number,
    startedAt: number,
  ): ScheduledRunRow {
    this.firing.add(task.id)
    this.ctx.db.update(scheduledTasks).set({ lastRunAt: startedAt }).where(eq(scheduledTasks.id, task.id)).run()
    if (trigger === 'schedule') this.advance(task, startedAt)

    const run: ScheduledRunRow = {
      id: randomUUID(),
      taskId: task.id,
      conversationId: null,
      trigger,
      status: 'checking',
      scheduledFor,
      startedAt,
      finishedAt: null,
      error: null,
      summary: null,
      checkExitCode: null,
      checkOutput: null,
      checkStderr: null,
      checkDurationMs: null,
    }
    // Unreviewed agent scripts execute neither checks nor LLM turns:
    // tasks rely on checks for filtering, so bypassing them would ignore that contract.
    if (task.checkApprovedAt === null) {
      run.status = 'skipped'
      run.finishedAt = startedAt
      run.error = "Agent-proposed check awaiting approval: nothing was started."
      this.ctx.db.insert(scheduledRuns).values(run).run()
      this.firing.delete(task.id)
      return run
    }
    this.ctx.db.insert(scheduledRuns).values(run).run()
    detach(this.completeCheck(task, run), 'scheduled task check')
    return run
  }

  private async completeCheck(task: ScheduledTaskRow, run: ScheduledRunRow): Promise<void> {
    const update = (patch: Partial<ScheduledRunRow>) =>
      this.ctx.db.update(scheduledRuns).set(patch).where(eq(scheduledRuns.id, run.id)).run()
    try {
      const directory = taskDirectory(this.ctx.db, task)
      const previous = this.previousRun(task.id)
      const result = await this.scripts.run((signal) => runCheck(task.checkScript ?? '', {
        taskId: task.id,
        taskName: task.name,
        projectId: task.projectId ?? '',
        cwd: directory,
        stateDir: checkStateDir(this.ctx.config.paths.data, task.id),
        firedAt: run.startedAt,
        trigger: run.trigger === 'manual' ? 'manual' : 'schedule',
        previous: previous && { startedAt: previous.startedAt, status: previous.status },
        timeoutMs: task.checkTimeoutSeconds * 1000,
      }, { signal }))
      // Ended by the scheduler's stop, not by itself: no verdict, no failure announced. The run
      // stays `checking` for the next start to mark interrupted.
      if (this.scripts.stopped) return
      const now = Date.now()
      update({
        checkExitCode: result.exitCode,
        checkOutput: result.stdout,
        checkStderr: result.stderr,
        checkDurationMs: result.durationMs,
      })

      if (result.verdict === 'skip') {
        update({ status: 'skipped', finishedAt: now, error: firstLine(result.stdout) ?? 'Nothing to do according to the check.' })
        return
      }
      if (result.verdict === 'error') {
        const detail = firstLine(result.stderr)
        const error = result.timedOut
          ? `Check interrupted after ${task.checkTimeoutSeconds} s.`
          : `Check failed (code ${result.exitCode ?? '?'})${detail ? ` : ${detail}` : ''}.`
        update({ status: 'failed', finishedAt: now, error })
        this.announceFailure(task.id, run.id, error)
        return
      }
      if (result.verdict === 'notify') {
        let summary: string
        try {
          summary = await this.notifyFromCheck(task, run, directory, result.stdout)
        } catch (err) {
          if (!(err instanceof NoticeContentError || err instanceof NotificationContentError)) throw err
          const error = `The check asked to notify, but ${err.message.charAt(0).toLowerCase()}${err.message.slice(1)}`
          update({ status: 'failed', finishedAt: Date.now(), error })
          this.announceFailure(task.id, run.id, error)
          return
        }
        update({ status: 'notified', finishedAt: Date.now(), summary: clip(summary, SUMMARY_MAX_CHARS) })
        // Telling what it found is the run's success: a failure series ends here.
        this.notifications?.resolve({ type: 'schedule', id: task.id }, 'scheduleFailed')
        return
      }

      // Tasks may change or disappear during checks:
      // launch using their current configuration or not at all.
      const current = this.ctx.db.select().from(scheduledTasks).where(eq(scheduledTasks.id, task.id)).get()
      if (!current) return
      const conversationId = await this.openSession(current, run.trigger, run.startedAt, undefined, result.stdout)
      update({ status: 'running', conversationId })
    } catch (err) {
      const error = `Lancement impossible : ${err instanceof Error ? err.message : String(err)}`
      update({ status: 'failed', finishedAt: Date.now(), error })
      this.announceFailure(task.id, run.id, error)
      this.logger.warn({ err, task: task.id }, 'scheduled run failed at its check')
    } finally {
      this.firing.delete(task.id)
    }
  }

  // --- Pending webhook calls -----------------------------------------------

  /** Runs accepted calls oldest first, one per automation. Calls queued when paused must not launch later: reactivation should not replay three-day-old queues. */
  private async drainWebhooks(): Promise<void> {
    const queued = this.ctx.db
      .select({ delivery: automationDeliveries, task: scheduledTasks, archivedAt: projects.archivedAt })
      .from(automationDeliveries)
      .innerJoin(scheduledTasks, eq(scheduledTasks.id, automationDeliveries.taskId))
      .leftJoin(projects, eq(projects.id, scheduledTasks.projectId))
      .where(eq(automationDeliveries.verdict, 'queued'))
      .orderBy(asc(automationDeliveries.receivedAt))
      .all()

    const started = new Set<string>()
    for (const { delivery, task, archivedAt } of queued) {
      if (!task.enabled || archivedAt) {
        setDeliveryOutcome(this.ctx.db, delivery.id, {
          verdict: 'disabled',
          reason: { code: 'paused_in_queue' },
        })
        continue
      }
      if (!tryParseAgentConfig(task.config)) {
        // Left queued, it would launch days later, once the newer version is back: from the log, that
        // version can still replay it.
        setDeliveryOutcome(this.ctx.db, delivery.id, {
          verdict: 'launch_failed',
          reason: { code: 'launch_failed', params: { message: new UnreadableRow('schedule').message } },
        })
        continue
      }
      if (started.has(task.id) || this.firing.has(task.id) || this.openRun(task.id)) continue
      // Chains may grow while waiting: recheck limits at launch.
      if (delivery.originConversationId) {
        const refusal = launchRefusal(this.ctx.db, delivery.originConversationId)
        if (refusal) {
          setDeliveryOutcome(this.ctx.db, delivery.id, { verdict: 'chain_refused', reason: refusal.reason })
          continue
        }
      }
      started.add(task.id)
      await this.fire(task, 'webhook', delivery.receivedAt, Date.now(), delivery)
    }
  }

  private openRun(taskId: string): ScheduledRunRow | undefined {
    return this.ctx.db
      .select()
      .from(scheduledRuns)
      .where(and(eq(scheduledRuns.taskId, taskId), inArray(scheduledRuns.status, ['running', 'checking'])))
      .get()
  }

  /** Arms the next run; completed one-shot tasks pause themselves. */
  private advance(task: ScheduledTaskRow, now: number): void {
    const cadence = readCadence(task.cadence)
    const nextRunAt = cadence.kind === 'once' ? null : nextScheduleRun(cadence, now, now)
    this.ctx.db
      .update(scheduledTasks)
      .set({ nextRunAt, enabled: nextRunAt !== null && task.enabled })
      .where(eq(scheduledTasks.id, task.id))
      .run()
  }

  /**
   * A due task saved by a newer version of Sillage: its next date moves on and nothing else does, so
   * that version finds it enabled and has nothing to catch up on. A one-shot task has no other
   * date: it stays due, since `advance` would pause it for good.
   */
  private passOver(task: ScheduledTaskRow, now: number): void {
    const nextRunAt = nextScheduleRun(readCadence(task.cadence), now, now)
    if (nextRunAt === null) return
    this.ctx.db.update(scheduledTasks).set({ nextRunAt }).where(eq(scheduledTasks.id, task.id)).run()
  }

  private async fire(
    task: ScheduledTaskRow,
    trigger: ScheduleRunTrigger,
    scheduledFor: number,
    /** Sweep timestamp rather than a new clock read: schedule the next run from the same instant used to determine this run was due. */
    startedAt: number,
    /** Accepted call for webhook runs. */
    delivery?: AutomationDeliveryRow,
  ): Promise<ScheduledRunRow> {
    this.firing.add(task.id)
    const run: ScheduledRunRow = {
      id: randomUUID(),
      taskId: task.id,
      conversationId: null,
      trigger,
      status: 'running',
      scheduledFor,
      startedAt,
      finishedAt: null,
      error: null,
      summary: null,
      checkExitCode: null,
      checkOutput: null,
      checkStderr: null,
      checkDurationMs: null,
    }

    try {
      // Advance before launching: CLI startup failures must not leave tasks due
      // and retrying every five seconds.
      this.ctx.db.update(scheduledTasks).set({ lastRunAt: startedAt }).where(eq(scheduledTasks.id, task.id)).run()
      if (trigger === 'schedule') this.advance(task, startedAt)

      run.conversationId = await this.openSession(task, trigger, startedAt, delivery)
    } catch (err) {
      run.status = 'failed'
      run.finishedAt = Date.now()
      run.error = `Lancement impossible : ${err instanceof Error ? err.message : String(err)}`
      this.logger.warn({ err, task: task.id }, 'scheduled run failed to launch')
    } finally {
      this.firing.delete(task.id)
    }

    this.ctx.db.insert(scheduledRuns).values(run).run()
    if (run.status === 'failed') this.announceFailure(task.id, run.id, run.error)
    if (delivery) {
      setDeliveryOutcome(this.ctx.db, delivery.id, run.conversationId
        ? { verdict: 'launched', runId: run.id, conversationId: run.conversationId }
        : { verdict: 'launch_failed', reason: { code: 'launch_failed', params: { message: run.error ?? '' } }, runId: run.id })
    }
    return run
  }

  /** Open a run's session and return its ID. */
  private async openSession(
    task: ScheduledTaskRow,
    trigger: ScheduleRunTrigger,
    startedAt: number,
    delivery?: AutomationDeliveryRow,
    /** Check output when a check ran. */
    checkOutput?: string,
  ): Promise<string> {
    const config = await this.registry.adapter(task.agent).resolveDefaults(parseAgentConfig(task.config))
    const conversationId = randomUUID()
    const text = delivery
      ? buildWebhookPrompt({ task, delivery, event: eventOf(delivery), conversationId, replay: false })
      : buildRunPrompt({
          task,
          trigger,
          firedAt: startedAt,
          previous: this.previousRun(task.id),
          publicUrl: this.ctx.config.server.publicUrl,
          checkOutput,
        })
    const row = await createConversation({ db: this.ctx.db, sessions: this.sessions, events: this.events }, {
      id: conversationId,
      projectId: task.projectId,
      // A personal task's runs share its directory, so each finds what the previous one left.
      workspaceId: task.projectId ? null : task.workspaceId,
      userId: task.userId,
      agent: task.agent,
      config,
      worktreeId: null,
      cardId: null,
      // Task name and time: under tasks, dates distinguish runs;
      // elsewhere (search, favorites), names identify them.
      title: `${task.name} · ${stamp(startedAt)}`,
      origin: null,
      scheduleId: task.id,
      firstMessage: {
        clientMessageId: randomUUID(),
        text,
        attachments: [],
        mentions: [],
        skills: [],
      },
    })
    if (delivery?.originConversationId) {
      // Ancestry read by chain limits: this session counts as launched
      // by the session whose marker appeared in the call.
      this.ctx.db.insert(agentRequests).values({
        id: randomUUID(),
        projectId: task.projectId,
        conversationId: delivery.originConversationId,
        kind: 'webhook_launch',
        payload: JSON.stringify({ taskId: task.id, deliveryId: delivery.id }),
        createdAt: startedAt,
        settledAt: startedAt,
        result: null,
        isError: false,
        launchedConversationId: row.id,
      }).run()
    }
    return row.id
  }

  /** Latest run actually opening a session, inherited by the next run. */
  private previousRun(taskId: string): ScheduledRunRow | null {
    return (
      this.ctx.db
        .select()
        .from(scheduledRuns)
        .where(
          and(
            eq(scheduledRuns.taskId, taskId),
            // Skipped or check-stopped runs leave nothing to pass on.
            isNotNull(scheduledRuns.conversationId),
            notInArray(scheduledRuns.status, ['running', 'checking']),
          ),
        )
        .orderBy(desc(scheduledRuns.startedAt))
        .limit(1)
        .get() ?? null
    )
  }

  // --- Active run monitoring -----------------------------------------------------

  /** Closes completed-session runs and stops overlong ones. Completion matches `notify_when_done`: no turn, background work or loop remains. Pending requests are not completion: humans may still answer, otherwise maximum duration eventually stops them. */
  private async settleRuns(now: number): Promise<void> {
    const open = this.ctx.db
      .select({ run: scheduledRuns, config: scheduledTasks.config, maxDurationMinutes: scheduledTasks.maxDurationMinutes })
      .from(scheduledRuns)
      .innerJoin(scheduledTasks, eq(scheduledTasks.id, scheduledRuns.taskId))
      .where(eq(scheduledRuns.status, 'running'))
      .all()

    for (const { run, config, maxDurationMinutes } of open) {
      // A run the newer version left open: it settles it, and tells of it, itself.
      if (!tryParseAgentConfig(config)) continue
      const thread = run.conversationId
        ? this.ctx.db
            .select({
              status: conversations.status,
              background: conversations.backgroundCount,
              loops: conversations.loopCount,
            })
            .from(conversations)
            .where(eq(conversations.id, run.conversationId))
            .get()
        : undefined

      if (!run.conversationId || !thread) {
        this.close(run, 'failed', now, 'The run conversation was deleted before completion.')
        continue
      }

      const verdict = conversationWorking(thread)
        ? ({ status: 'pending' } as const)
        : restingRunVerdict(this.log, run.conversationId, thread.status)

      if (verdict.status === 'pending') {
        if (now - run.startedAt < maxDurationMinutes * 60_000) continue
        const reason = `Maximum duration reached (${maxDurationMinutes} min): the run was interrupted.`
        this.log.append(run.conversationId, {
          type: 'error',
          code: 'schedule_timeout',
          message: reason,
          recoverable: true,
        })
        await this.sessions.terminate(run.conversationId)
        this.close(run, 'timed_out', now, reason)
        continue
      }

      if (verdict.status === 'failed') this.close(run, 'failed', now, verdict.error)
      else this.close(run, 'succeeded', now, null)
    }
  }

  private close(
    run: ScheduledRunRow,
    status: 'succeeded' | 'failed' | 'timed_out',
    now: number,
    error: string | null,
  ): void {
    const reply = run.conversationId ? this.log.lastAssistantText(run.conversationId) : null
    this.ctx.db
      .update(scheduledRuns)
      .set({
        status,
        finishedAt: now,
        error,
        summary: reply ? clip(reply, SUMMARY_MAX_CHARS) : null,
      })
      .where(eq(scheduledRuns.id, run.id))
      .run()
    if (status !== 'succeeded') this.announceFailure(run.taskId, run.id, error)
    // A success ends the failure series: its notification leaves Activity. Only that kind: a
    // notice the run just sent (notify_user) shares the task as its source and stays.
    else this.notifications?.resolve({ type: 'schedule', id: run.taskId }, 'scheduleFailed')
  }

  /**
   * Tells the owner a task started failing: a failed launch, a failed check, a run that failed or
   * ran out of time. Only the first failure of a series: an hourly task failing for a day would
   * otherwise send 24 notifications. Skipped runs (the check found nothing to do) are neither
   * failures nor successes and do not end a series; a notified one (it had something to tell) is
   * a success. Before this, failures only reached the run
   * history, and a nightly task could fail for days before anyone opened its page.
   */
  /**
   * A check's notify exit: its output becomes a notice to the task's owner, and no session starts,
   * so the run costs no tokens. Same content and limits as `notify_user`; files come from the
   * project root or the task's state directory, where a script keeps what it fetched.
   */
  private async notifyFromCheck(task: ScheduledTaskRow, run: ScheduledRunRow, workspacePath: string, stdout: string): Promise<string> {
    if (!this.notifications) throw new NoticeContentError('Notifications are unavailable on this server.')
    const notice = parseCheckNotice(stdout)
    const actions = [...noticeLinks(notice.links), ...noticeRunButtons(this.ctx.db, task.projectId, null, notice.actions)]
    const files = await readNoticeFiles(notice.files, workspacePath, checkStateDir(this.ctx.config.paths.data, task.id))
    const project = task.projectId ? this.ctx.db.select({ name: projects.name }).from(projects).where(eq(projects.id, task.projectId)).get() : undefined
    await this.notifications.dispatch(task.userId, {
      kind: 'notice',
      source: { type: 'schedule', id: task.id },
      projectId: task.projectId,
      markdown: notice.details ?? undefined,
      attachments: files,
      actions,
      // A push needs a body: the task's name says what spoke when the script printed only a title.
      push: { kind: 'notice', title: notice.title, body: notice.body || task.name, url: NOTIFICATIONS_PATH, tag: `notice-check-${run.id}` },
      toast: {
        kind: 'notice', title: notice.title, body: notice.body, conversationId: null, taskId: task.id, projectId: task.projectId,
        projectName: project?.name ?? '', sourceLabel: task.name, sourceKind: readCadence(task.cadence).kind === 'webhook' ? 'webhook' : 'schedule',
      },
    })
    return [notice.title, notice.body].filter(Boolean).join(' — ')
  }

  private announceFailure(taskId: string, runId: string, error: string | null): void {
    if (!this.notifications) return
    try {
      const task = this.ctx.db.select().from(scheduledTasks).where(eq(scheduledTasks.id, taskId)).get()
      if (!task) return
      const previous = this.ctx.db
        .select({ status: scheduledRuns.status })
        .from(scheduledRuns)
        .where(and(eq(scheduledRuns.taskId, taskId), ne(scheduledRuns.id, runId), inArray(scheduledRuns.status, ['succeeded', 'notified', 'failed', 'timed_out'])))
        .orderBy(desc(scheduledRuns.startedAt))
        .limit(1)
        .get()
      if (previous && previous.status !== 'succeeded' && previous.status !== 'notified') return
      const url = schedulePath(task)
      detach(this.notifications.dispatch(task.userId, {
        kind: 'scheduleFailed',
        source: { type: 'schedule', id: task.id },
        projectId: task.projectId,
        // An automation runs from a received call: it is replayed from its log, not run again bare.
        actions: readCadence(task.cadence).kind === 'webhook' ? [] : [{ id: 'retry', kind: 'run', label: 'retry', operation: { type: 'schedule.rerun', taskId: task.id } }],
        push: { title: 'Une tâche planifiée échoue', body: task.name, url, tag: `schedule-${task.id}`, kind: 'scheduleFailed' },
        toast: { kind: 'scheduleFailed', taskId: task.id, projectId: task.projectId, taskName: task.name, error },
      }), 'scheduled task failure notification')
    } catch (err) {
      this.logger.warn({ err, task: taskId }, 'scheduled task failure notification failed')
    }
  }
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`
}

/** Compact server-local date and time for run titles. */
function stamp(ts: number): string {
  const date = new Date(ts)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const RUN_OUTCOMES: Record<ScheduledRunRow['status'], string> = {
  checking: 'checking',
  running: 'still running',
  succeeded: 'completed normally',
  failed: 'failed',
  timed_out: 'interrupted after exceeding the maximum duration',
  skipped: 'skipped',
  notified: 'its check notified the owner without starting a session',
}

/** First run message: agent situation followed by task prompt. Written for the model in English like other Sillage injections. First state that nobody is at the keyboard: questions or permission waits would otherwise hang until maximum duration. Fresh sessions lack previous-run context; its date, conversation link and last answer provide minimal continuity, supplemented by project memory and cards. Prompts may interpolate `{{date}}`, `{{previous_run_date}}`, `{{previous_run_url}}` and `{{previous_run_summary}}` anywhere. */
export function buildRunPrompt(input: {
  task: Pick<ScheduledTaskRow, 'name' | 'prompt' | 'projectId' | 'maxDurationMinutes'>
  trigger: ScheduleRunTrigger
  firedAt: number
  previous: Pick<ScheduledRunRow, 'startedAt' | 'status' | 'conversationId' | 'summary' | 'error'> | null
  publicUrl: string
  /** Check output when it allowed the turn to proceed. */
  checkOutput?: string | null
}): string {
  const { task, trigger, firedAt, previous, publicUrl } = input
  const checkOutput = input.checkOutput?.trim() ?? ''
  const date = stamp(firedAt)
  const previousDate = previous ? stamp(previous.startedAt) : ''
  const previousUrl = previous?.conversationId
    ? `${publicUrl.replace(/\/+$/, '')}${conversationPath({ id: previous.conversationId, projectId: task.projectId })}`
    : ''
  const previousSummary = previous?.summary ?? ''

  const header = [
    `[Sillage scheduled task “${task.name}” — run at ${date}${trigger === 'manual' ? ', started manually' : ''}]`,
    '',
    `You are running unattended in a fresh session opened by the Sillage scheduler: nobody is at the keyboard. Do not ask questions or request confirmation, as nobody would answer. Decide and state your assumptions in your final reply. ${task.projectId
      ? 'For work requiring approval or outside your instructions, create a card (create_card) instead of doing it.'
      // A personal task has no board: what needs the user goes to them directly.
      : 'This is a personal task of the user, outside any project, working in its own directory, which every run of the task shares. For work requiring approval or outside your instructions, do not do it: tell the user with notify_user, or in your final reply.'} The run is interrupted after ${task.maxDurationMinutes} min. Your final reply is passed to the next run: give a short account of your findings and actions.`,
    '',
  ]

  if (previous) {
    header.push(
      `Previous run: ${previousDate}, ${RUN_OUTCOMES[previous.status]}${previous.error ? ` (${previous.error})` : ''}.`,
    )
    if (previous.conversationId) {
      header.push(`Its thread: ${previousUrl} (use read_conversation with id ${previous.conversationId} to read it).`)
    }
    header.push(
      previousSummary
        ? `Its final reply:\n${previousSummary.replace(/^/gm, '> ')}`
        : 'It left no reply.',
    )
  } else {
    header.push('This is the first run of this task.')
  }

  // Check findings justify this turn: include them even when instructions omit
  // them, avoiding duplication when instructions already include them.
  if (checkOutput && !/\{\{\s*check_output\s*\}\}/.test(task.prompt)) {
    header.push('', 'The task check script allowed this turn to start. Its output:', '```', checkOutput, '```')
  }

  const variables: Record<string, string> = {
    date,
    previous_run_date: previousDate,
    previous_run_url: previousUrl,
    previous_run_summary: previousSummary,
    check_output: checkOutput,
  }
  const prompt = task.prompt.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, key: string) => variables[key] ?? whole)

  return `${header.join('\n')}\n\n---\n\n${prompt}`
}

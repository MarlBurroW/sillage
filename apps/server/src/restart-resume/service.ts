import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { conversations, restartResumes, reviewGuides, type ConversationRow, type Db, type RestartResumeRow } from '@sillage/db'
import {
  featureExists,
  featureOn,
  parsePullRequestWake,
  RESTART_RESUMED_NOTICE,
  tryParseAgentConfig,
  type ContentBlock,
  type InstanceCapabilities,
  type JournalEntry,
  type RestartResumeDto,
  type RestartResumeReason,
} from '@sillage/protocol'
import { conversationChange, type AppEvents } from '../events/app-events.js'
import type { EventLog } from '../events/event-log.js'
import { PeriodicTask } from '../lifecycle/periodic-task.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { readUserSettings } from '../settings/user-settings.js'
import type { PreviousRun } from './cuts.js'

/** The start settles first: pages reconnect, and a session that brings Sillage down is not back at once. */
const FIRST_PASS_MS = 15_000
const PASS_MS = 10_000
/** CLIs started per pass: all of them at once is the memory peak that may have caused the crash. */
const PER_PASS = 2

const HEADER = '[Sillage — automatic resume after a restart]'
const LOST = 'Sillage restarted and stopped your CLI in the middle of your previous turn. Anything it was running (commands, sub-agents, background tasks, dev servers, loops) stopped with it.'
const CHECK = 'Before going on, check the actual state of the files, of Git and of any command or external action that was in progress: it may have finished, or stopped halfway. Do not repeat one that already took effect. Start again what you still need in the background, then finish the work.'
const ASK_AGAIN = 'You were waiting for an answer from the user (a question, a permission or a plan) and that request is gone: it was neither approved nor refused. Ask again if you still need it, and do not assume an answer.'

/** The agent reads the header first: it says who is speaking and why. */
export function restartResumeText(awaiting: boolean): string {
  return [HEADER, LOST, ...(awaiting ? [ASK_AGAIN] : []), CHECK].join('\n\n')
}

/**
 * Resumes the sessions a restart cut mid-turn (`cuts.ts` notes them). At start each one is decided
 * once: resumed by the next passes, offered to its owner, or left alone when something else answers
 * for it (a scheduled run starts over, an API caller was told its task failed). Anyone writing in
 * the session settles it.
 *
 * Two guards keep a session that brings Sillage down from doing it again: after a crash it resumes
 * once until someone writes in it, and nothing resumes by itself while Sillage crashes repeatedly.
 * An orderly restart has no such limit: the session did not cause it.
 */
export class RestartResumeService {
  private unsubscribe: (() => void) | null = null
  private readonly loop: PeriodicTask

  constructor(
    private readonly db: Db,
    private readonly log: EventLog,
    private readonly sessions: Pick<SessionManager, 'sendMessage'> & Partial<Pick<SessionManager, 'resumeHold'>>,
    private readonly events: Pick<AppEvents, 'listsChanged'>,
    private readonly capabilities: InstanceCapabilities,
    private readonly previous: PreviousRun,
    private readonly logger: Logger = subsystemLogger('restart-resume'),
  ) {
    this.loop = new PeriodicTask({ name: 'restart resume pass', everyMs: PASS_MS, first: FIRST_PASS_MS, run: (signal) => this.pass(signal), logger })
  }

  start(): void {
    this.decide()
    this.unsubscribe = this.log.subscribeAll((entry) => this.observe(entry))
    this.loop.start()
  }

  stop(): Promise<void> {
    this.unsubscribe?.()
    this.unsubscribe = null
    return this.loop.stop()
  }

  /** What the previous server cut, and what it had not resumed yet. */
  private decide(): void {
    const rows = this.db.select({ row: restartResumes, conversation: conversations }).from(restartResumes)
      .innerJoin(conversations, eq(conversations.id, restartResumes.conversationId))
      .where(inArray(restartResumes.status, ['cut', 'scheduled'])).all()
    let scheduled = 0
    for (const { row, conversation } of rows) {
      // Saved by a newer version: its cut waits, undecided, for that version.
      if (!tryParseAgentConfig(conversation.config)) {
        this.update(row, { status: 'cut' })
        continue
      }
      const afterCrash = this.previous.crashed
      if (!this.resumable(row, conversation)) {
        this.update(row, { status: 'skipped', afterCrash, resolvedAt: Date.now() })
        continue
      }
      const reason = this.holdReason(conversation)
      this.update(row, { status: reason ? 'offered' : 'scheduled', reason, afterCrash })
      if (!reason) scheduled += 1
    }
    if (rows.length > 0) this.logger.info({ cut: rows.length, scheduled, ...this.previous }, 'sessions cut by the restart')
  }

  private resumable(row: RestartResumeRow, conversation: ConversationRow): boolean {
    // Its message waits in the queue with a button of its own, or a new session would start without its history.
    if (row.undelivered || !conversation.agentSessionId) return false
    if (conversation.archivedAt !== null || conversation.status !== 'interrupted') return false
    // Reported as failed already: a run starts over, and an API caller decides for its task.
    if (conversation.scheduleId || conversation.benchmarkId || conversation.createdByTokenId) return false
    return !this.db.select({ id: reviewGuides.id }).from(reviewGuides).where(eq(reviewGuides.writerId, conversation.id)).get()
  }

  private holdReason(conversation: ConversationRow): RestartResumeReason | null {
    const held = this.sessions.resumeHold?.(conversation.agent)
    if (held) return held
    if (!featureExists('restartResume', this.capabilities)) return 'manual'
    if (!featureOn(readUserSettings(this.db, conversation.userId), 'restartResume')) return 'manual'
    if (this.previous.crashLoop) return 'crash_loop'
    if (!this.previous.crashed) return null
    const resumed = this.db.select({ id: restartResumes.id }).from(restartResumes)
      .where(and(eq(restartResumes.conversationId, conversation.id), eq(restartResumes.status, 'resumed'), eq(restartResumes.afterCrash, true), isNull(restartResumes.supersededAt)))
      .limit(1).get()
    return resumed ? 'already_resumed' : null
  }

  /** The account's cut sessions still to resume, oldest cut first. */
  list(userId: string): RestartResumeDto[] {
    return this.open(userId).map(({ row, conversation }) => ({
      conversationId: conversation.id,
      projectId: conversation.projectId,
      title: conversation.title,
      status: row.status as RestartResumeDto['status'],
      reason: row.reason,
      cutAt: row.createdAt,
    }))
  }

  private open(userId: string) {
    return this.db.select({ row: restartResumes, conversation: conversations }).from(restartResumes)
      .innerJoin(conversations, eq(conversations.id, restartResumes.conversationId))
      .where(and(eq(conversations.userId, userId), inArray(restartResumes.status, ['scheduled', 'offered']), eq(conversations.status, 'interrupted'), isNull(conversations.archivedAt)))
      .orderBy(asc(restartResumes.createdAt)).all()
      // One a newer version offered stays its offer: this one can neither open nor resume the session.
      .filter(({ conversation }) => tryParseAgentConfig(conversation.config))
  }

  /** The owner asks for these offered sessions, or for all of them: the first start at once, the others with the next passes. */
  request(userId: string, conversationIds?: readonly string[]): RestartResumeDto[] {
    this.settleOffers(userId, conversationIds, { status: 'scheduled', reason: null })
    this.loop.kick()
    return this.list(userId)
  }

  dismiss(userId: string, conversationIds?: readonly string[]): RestartResumeDto[] {
    this.settleOffers(userId, conversationIds, { status: 'cancelled', reason: null, resolvedAt: Date.now() })
    return this.list(userId)
  }

  private settleOffers(userId: string, conversationIds: readonly string[] | undefined, patch: Partial<RestartResumeRow>): void {
    for (const { row, conversation } of this.open(userId)) {
      if (row.status !== 'offered' || (conversationIds && !conversationIds.includes(conversation.id))) continue
      this.update(row, patch)
      this.changed(conversation)
    }
  }

  /** Synchronous and cheap: every journal entry passes here. */
  private observe({ conversationId, event }: JournalEntry): void {
    if (event.type !== 'message.completed' || event.role !== 'user') return
    try {
      this.written(conversationId, event.blocks)
    } catch (err) {
      this.logger.warn({ err, conversation: conversationId }, 'restart resume watch failed')
    }
  }

  private written(conversationId: string, blocks: ContentBlock[]): void {
    const text = blocks.find((block) => block.type === 'text')?.text ?? ''
    if (text.startsWith(HEADER)) return
    const now = Date.now()
    // Whoever wrote, the session goes on without us.
    const settled = this.db.update(restartResumes).set({ status: 'cancelled', reason: null, resolvedAt: now })
      .where(and(eq(restartResumes.conversationId, conversationId), inArray(restartResumes.status, ['scheduled', 'offered']))).run()
    // A pull request watch is not a person: it leaves the guard in place.
    if (!parsePullRequestWake(text)) {
      this.db.update(restartResumes).set({ supersededAt: now })
        .where(and(eq(restartResumes.conversationId, conversationId), eq(restartResumes.status, 'resumed'), isNull(restartResumes.supersededAt))).run()
    }
    if (settled.changes === 0) return
    const conversation = this.db.select().from(conversations).where(eq(conversations.id, conversationId)).get()
    if (conversation) this.changed(conversation)
  }

  /** One pass now, for tests. */
  tick(): Promise<void> {
    return this.loop.tick()
  }

  private async pass(signal: AbortSignal): Promise<void> {
    const due = this.db.select({ row: restartResumes, conversation: conversations }).from(restartResumes)
      .innerJoin(conversations, eq(conversations.id, restartResumes.conversationId))
      .where(eq(restartResumes.status, 'scheduled')).orderBy(asc(restartResumes.createdAt)).all()
    let started = 0
    for (const { row, conversation } of due) {
      // Still scheduled at the next start.
      if (signal.aborted || started >= PER_PASS) return
      if (conversation.archivedAt !== null || conversation.status !== 'interrupted') {
        this.update(row, { status: 'cancelled', resolvedAt: Date.now() })
        this.changed(conversation)
        continue
      }
      // Its owner asked, or the agent went away since: said again rather than failed in the thread.
      if (this.sessions.resumeHold?.(conversation.agent) === 'agent_unavailable') {
        this.update(row, { status: 'offered', reason: 'agent_unavailable' })
        this.changed(conversation)
        continue
      }
      started += 1
      await this.resume(row, conversation, signal)
    }
  }

  private async resume(row: RestartResumeRow, conversation: ConversationRow, signal: AbortSignal): Promise<void> {
    // Before sending: a session that brings Sillage down here must be found resumed at the next start.
    this.update(row, { status: 'resumed', reason: null, resolvedAt: Date.now() })
    try {
      this.log.append(conversation.id, {
        type: 'agent.notice',
        code: RESTART_RESUMED_NOTICE,
        message: 'Sillage resumed the session after a restart.',
        level: 'info',
      })
      await this.sessions.sendMessage(conversation.id, randomUUID(), restartResumeText(row.awaiting))
    } catch (err) {
      // Retried at the next start when this one is stopping; otherwise its owner decides.
      this.update(row, signal.aborted ? { status: 'scheduled', resolvedAt: null } : { status: 'offered', reason: 'failed', resolvedAt: null })
      this.logger.warn({ err, conversation: conversation.id }, 'session not resumed after the restart')
    }
    this.changed(conversation)
  }

  private update(row: RestartResumeRow, patch: Partial<RestartResumeRow>): void {
    this.db.update(restartResumes).set(patch).where(eq(restartResumes.id, row.id)).run()
  }

  private changed(conversation: ConversationRow): void {
    this.events.listsChanged(conversationChange(conversation))
  }
}

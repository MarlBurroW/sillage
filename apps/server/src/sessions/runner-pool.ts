import { RunnerExitTimeout } from '../agents/session-close.js'
import { statSync } from 'node:fs'
import type { ConversationRow, Db } from '@sillage/db'
import { DETACHED_WORK_EVICTED_NOTICE, type AgentKind, type ConversationStatus } from '@sillage/protocol'
import type { AgentRegistry } from '../agents/registry.js'
import type { AgentRunner, RunnerContext } from '../agents/types.js'
import type { Config } from '../config.js'
import type { EventLog } from '../events/event-log.js'
import type { TurnUsageRecorder } from '../consumption/recorder.js'
import { detach } from '../detach.js'
import { DomainError } from '../errors.js'
import { readAppSettings } from '../settings/app-settings.js'
import { canonicalMainFolder } from '../projects/folder-path.js'
import { resolveConversationCwd } from '../workspace.js'
import type { RunnerLease } from './runner-context.js'
import { clearActivity, closeDetachedWork } from './session-journal.js'
import { subsystemLogger } from '../logging/logger.js'

export interface ManagedRunner {
  /** The CLI keeps its launch directory even if the project changes its main folder. */
  cwd: string
  runner: AgentRunner
  /** ACP runners retain their slot until native storage is closed. Null retries an unconfirmed exit. */
  closing?: Promise<void> | null
  lastActivity: number
  status: ConversationStatus
  idleTimer: NodeJS.Timeout | null
  /** Live background work from the latest `background.updated`, held in memory rather than databases because it belongs to CLI processes and dies with them. Reloaded conversations have none after restart. */
  background: number
  /** Armed loops from the latest `loops.updated`, memory-only like background work because they cannot outlive CLI processes. */
  loops: number
  /** Reason a runner needs restarting when settings cannot apply live during turns. Restart waits for turn completion; otherwise null. See `reloadConfig`. */
  pendingRestart: string | null
  /** Identity of this runner's context: see `RunnerLease`. */
  lease: RunnerLease
}

/** What the pool needs from the session manager, which knows the conversation's phase and queue. */
export interface RunnerPoolHooks {
  /** Nothing would be lost by stopping this CLI now, apart from detached work. */
  isQuiescent(conversationId: string): boolean
  /** Throws once the daemon is stopping. */
  assertOpen(): void
  loadConversation(conversationId: string): ConversationRow
  assertCliEnabled(kind: AgentKind): void
  buildContext(conversation: ConversationRow, lease: RunnerLease): RunnerContext
  /** The runner stopped for good: its queued messages can no longer depart. */
  expireQueue(conversationId: string): void
  broadcastStatus(conversationId: string, status: ConversationStatus, warm: boolean): void
}

/** Live CLI runners: start (one per conversation, within the session limit), inactivity reaping and stop. */
export class RunnerPool {
  readonly runners = new Map<string, ManagedRunner>()
  /** In-progress starts so concurrent sends wait instead of duplicate processes. */
  readonly starting = new Map<string, Promise<AgentRunner>>()

  constructor(
    private readonly db: Db,
    private readonly log: EventLog,
    private readonly config: Config,
    private readonly registry: AgentRegistry,
    /** Absent in tests that do not look at consumption. */
    private readonly usage: TurnUsageRecorder | null,
    private readonly hooks: RunnerPoolHooks,
  ) {}

  /** Work living in the CLI process beyond turns (dev servers, loops): stopping the process ends it. */
  hasDetachedWork(conversationId: string): boolean {
    const managed = this.runners.get(conversationId)
    return Boolean(managed && (managed.background > 0 || managed.loops > 0))
  }

  /** Makes room at session limits by stopping the oldest idle runner, which resumes on the next message without user loss. Reject when all work rather than exceed machine memory budgets. */
  private async makeRoom(): Promise<void> {
    // Reread limits at every start: settings are editable through the interface,
    // whereas constructor-captured values would wait for restart.
    const limit = readAppSettings(this.db, this.config).maxConcurrentSessions

    // Loop rather than stop once: lowering limits through the interface can leave
    // more live runners than available capacity.
    while (this.runners.size >= limit) {
      // A runner still starting, or about to receive a message, has an idle status: the phase
      // tells it apart, evicting it would cut a launch in progress. Runners hosting a dev server
      // or a loop go last, since stopping them ends that work too.
      const idle = [...this.runners.entries()]
        .filter(([id]) => this.hooks.isQuiescent(id))
        .sort((a, b) => Number(this.hasDetachedWork(a[0])) - Number(this.hasDetachedWork(b[0])) || a[1].lastActivity - b[1].lastActivity)

      const oldest = idle[0]
      if (!oldest) {
        throw new DomainError(
          'session_limit_reached',
          'All {limit} concurrent sessions are busy. Wait for a conversation to finish.',
          { status: 503, params: { limit } },
        )
      }

      // Every quiet CLI hosts detached work: the oldest one goes anyway, but its thread must say
      // why its background tasks stopped, or the cut looks like a silent crash.
      const evictedWork = this.hasDetachedWork(oldest[0])
      await this.stop(oldest[0])
      if (evictedWork) {
        this.log.append(oldest[0], {
          type: 'agent.notice',
          code: DETACHED_WORK_EVICTED_NOTICE,
          message: `The concurrent session limit (${limit}) was reached: Sillage stopped this CLI and its background tasks.`,
          level: 'warning',
          details: { limit },
        })
      }
    }
  }

  async ensure(conversation: ConversationRow): Promise<AgentRunner> {
    const existing = this.runners.get(conversation.id)
    if (existing?.closing !== undefined) {
      await this.stop(conversation.id, { keepQueue: true })
      return this.ensure(conversation)
    }
    if (existing) return existing.runner

    // Only one startup per conversation: `makeRoom` yields control, so concurrent sends
    // could launch duplicate CLIs,
    // one leaking forever.
    const inFlight = this.starting.get(conversation.id)
    if (inFlight) return inFlight

    const starting = this.start(conversation.id, conversation.agent).finally(() => {
      // A start given up by `abandon` may end after its successor began.
      if (this.starting.get(conversation.id) === starting) this.starting.delete(conversation.id)
    })
    this.starting.set(conversation.id, starting)
    return starting
  }

  private async start(conversationId: string, agent: AgentKind): Promise<AgentRunner> {
    // A CLI started now would outlive the `stopAll` snapshot, with nothing left to stop it.
    this.hooks.assertOpen()
    await this.makeRoom()
    // The context takes its binary from the CLI's latest probe (`CliBinary.launchPath`): a minute
    // old at most, so an update made outside Sillage reaches the next session.
    await this.registry.adapter(agent).cli.status()

    // Reread from the database: previous runners may have set agentSessionId.
    const fresh = this.hooks.loadConversation(conversationId)
    // Last guard before spawning: queued deliveries outlive the check made when they were accepted.
    this.hooks.assertCliEnabled(fresh.agent)
    // Spawning in a missing directory fails with ENOENT, which the Claude SDK reports as a broken binary.
    const cwd = resolveConversationCwd(this.db, fresh)
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`The working directory ${cwd} does not exist: check the project's path.`)
    }
    const lease: RunnerLease = { conversationId }
    const context = this.hooks.buildContext(fresh, lease)
    const runner = this.registry.adapter(fresh.agent).createRunner(context)

    this.runners.set(conversationId, {
      cwd: canonicalMainFolder(context.cwd),
      runner,
      lastActivity: Date.now(),
      status: 'idle',
      idleTimer: null,
      background: 0,
      loops: 0,
      pendingRestart: null,
      lease,
    })

    try {
      await runner.start()
    } catch (err) {
      const current = this.runners.get(conversationId)?.lease === lease
      if (runner.requiresConfirmedExit && current) {
        await this.stop(conversationId, { keepQueue: true })
      } else {
        if (current) this.runners.delete(conversationId)
        // A start given up by `abandon` can fail after its successor began: that one's activity stays.
        if (current || !this.runners.has(conversationId)) clearActivity(this.db, conversationId)
        await runner.stop().catch(() => undefined)
      }
      throw err
    }
    // A stop can race a cold start. A runner waiting for native exit still owns its slot,
    // but no new prompt can be handed to it.
    const current = this.runners.get(conversationId)
    if (current?.lease === lease && current.closing !== undefined) {
      await this.stop(conversationId, { keepQueue: true })
      throw new Error('The session was stopped while its CLI was starting.')
    }
    if (current?.lease !== lease) {
      await runner.stop().catch(() => undefined)
      throw new Error('The session was stopped while its CLI was starting.')
    }
    return runner
  }

  /**
   * Gives up on a CLI that stopped answering. Its start in progress is forgotten, so the next
   * message starts a fresh CLI instead of waiting on the same one; if it ends one day, it finds
   * another lease and stops its runner. The process is stopped without waiting, as it may not
   * answer that either. Queued messages stay for the fresh one.
   */
  abandon(conversationId: string): void {
    this.starting.delete(conversationId)
    detach(this.stop(conversationId, { keepQueue: true }), 'stopping a CLI that stopped answering')
  }

  touch(conversationId: string): void {
    const managed = this.runners.get(conversationId)
    if (!managed) return

    managed.lastActivity = Date.now()
    this.armIdleTimer(conversationId, managed)
  }

  private armIdleTimer(conversationId: string, managed: ManagedRunner): void {
    if (managed.idleTimer) clearTimeout(managed.idleTimer)
    managed.idleTimer = setTimeout(
      () => this.reapIfIdle(conversationId),
      this.config.limits.sessionIdleTimeoutMin * 60 * 1000,
    )
    // Idle runners alone must not keep processes alive.
    managed.idleTimer.unref()
  }

  /** Inactivity deadline. User actions alone advance timers, so long autonomous turns previously expired and were interrupted: rearm while busy. Pending requests are also busy, as `isBusy` consistently reports. Waiting CLI tool calls consume nothing, and reaping lost questions and killed sessions after timers partly consumed by prior agent work; human requests must wait as long as needed. Detached work also counts: background dev servers live within CLI processes and must not die thirty minutes after messages. Check separately from `isBusy`, whose queue/control meaning remains 'CLI has control'; conversations hosting dev servers are still available for messages. */
  private reapIfIdle(conversationId: string): void {
    const managed = this.runners.get(conversationId)
    if (!managed) return

    if (!this.hooks.isQuiescent(conversationId) || this.hasDetachedWork(conversationId)) {
      this.armIdleTimer(conversationId, managed)
      return
    }

    detach(this.stop(conversationId), 'idle runner reaping')
  }

  /** `keepQueue` preserves queues for intentional restarts immediately followed by fresh runners. Other stops are final. */
  async stop(
    conversationId: string,
    { keepQueue = false }: { keepQueue?: boolean } = {},
  ): Promise<void> {
    const managed = this.runners.get(conversationId)
    if (!managed) return

    // Pending messages cannot depart after runner shutdown: leaving them queued
    // would silently lose them at the next message.
    if (!keepQueue) this.hooks.expireQueue(conversationId)
    if (managed.closing) return managed.closing

    const waitForExit = managed.runner.requiresConfirmedExit
    if (!waitForExit) this.runners.delete(conversationId)
    this.usage?.forget(conversationId)
    clearActivity(this.db, conversationId)
    if (managed.idleTimer) clearTimeout(managed.idleTimer)
    try {
      const stopping = managed.runner.stop()
      if (waitForExit) managed.closing = stopping
      await stopping
    } catch (err) {
      if (err instanceof RunnerExitTimeout) {
        managed.closing = null
        throw err
      }
      // The rest still has to run: background work closed in the journal, cold status announced.
      subsystemLogger('sessions', { conversationId }).error({ err }, 'stopping the runner failed')
    }
    if (waitForExit) this.runners.delete(conversationId)
    // After shutdown, CLIs can no longer overwrite our final list;
    // synchronous writes persist even when daemon shutdown
    // follows immediately.
    closeDetachedWork(this.log, conversationId, managed.loops > 0)

    // Runner expiry does not change status: broadcast cold state or interfaces
    // would keep showing nonexistent warm sessions. Unless a successor already serves the
    // conversation (a configuration restart, a project move): it owns the status now.
    if (this.runners.has(conversationId)) return
    this.hooks.broadcastStatus(conversationId, managed.status, false)
  }
}

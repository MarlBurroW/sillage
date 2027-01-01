import { canonicalMainFolder } from '../projects/folder-path.js'
import { isUnder } from '../agents/paths.js'
import { detach } from '../detach.js'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { statusPatch } from '../conversations/status-change.js'
import { clearTurnStop, recordTurnStop } from '../restart-resume/cuts.js'
import { conversations, type ConversationRow, type Db } from '@sillage/db'
import {
  AUTO_REVIEW_ALLOWED_NOTICE,
  AUTO_REVIEW_DENIED_NOTICE,
  configAccount,
  type AgentConfig,
  type AgentKind,
  type BackgroundTaskOutput,
  type ConversationStatus,
  type RestartResumeReason,
  type SideExchange,
  type ThreadGoalBody,
  type ThreadGoalDto,
  type SillageEvent,
} from '@sillage/protocol'
import { installedCapabilities, installedModels, type AgentRegistry } from '../agents/registry.js'
import { readStoredConfig } from '../conversations/stored-config.js'
import { adoptSessionTitle } from '../conversations/title.js'
import { checkpointBeforeProjectMove } from '../conversations/project-transfer.js'
import type { SecretStore } from '../secrets/store.js'
import type { AccountProviders } from '../agents/accounts.js'
import { AgentStartError } from '../agents/start-error.js'
import { ghReceivesSillageToken } from '../git-credential/session-env.js'
import type {
  AgentRunner,
  ElicitationAnswer,
  OutgoingAttachment,
  OutgoingMention,
  PermissionDecision,
  PlanReview,
  QuestionAnswer,
  SteerOptions,
} from '../agents/types.js'
import type { Config } from '../config.js'
import type { EventLog } from '../events/event-log.js'
import { resolveConversationCwd, resolveMention } from '../workspace.js'
import { badRequest, conflict, DomainError, notFound } from '../errors.js'
import type { TurnUsageRecorder } from '../consumption/recorder.js'
import { notifyIfAway, type ConversationNotifier } from './session-notifications.js'
import { closeInterruptedTurn, closeOpenTurn, expireOpenPrompts, recoverInterrupted, statusSnapshot } from './session-journal.js'
import { SessionAccounts } from './session-accounts.js'
import { RunnerContextFactory, type RunnerTools } from './runner-context.js'
import { hasMessageReceipt, identity, MessageQueue } from './message-queue.js'
import { TurnCheckpoints, type RestoreResult } from './turn-checkpoints.js'
import type { MoveOptions } from '../conversations/project-transfer.js'
import { ProjectMoves } from './project-moves.js'
import { RunnerPool } from './runner-pool.js'
import { MessageDelivery } from './message-delivery.js'
import { Deadline, DELIVERY_DEADLINES, DeliveryTimeout, type DeliveryDeadlines } from './deadline.js'
import { LiveConfig } from './live-config.js'
import { CliGate } from './cli-gate.js'
import type { PriceCatalog } from '../pricing/catalog.js'
import { subsystemLogger } from '../logging/logger.js'
import { AppEvents, type StatusBroadcast } from '../events/app-events.js'

export type { ConversationNotifier } from './session-notifications.js'

/**
 * Where a conversation stands. That state is spread over the runner map, the delivery and the
 * start in progress and the move lock; every decision (queue or send, evict, reap, move, update
 * the CLI, release) reads it through `phase` instead of testing its own subset of those maps, which
 * is how eviction once ignored deliveries and a stop during a cold start was lost.
 */
type ConversationPhase =
  /** No CLI process and nothing on the way. */
  | 'cold'
  /** A CLI is starting outside a send (compaction on a cold conversation). */
  | 'starting'
  /** A message is announced and on its way to the CLI, whose start it may be waiting for. */
  | 'delivering'
  /** The conversation is changing project; its runner is being stopped. */
  | 'moving'
  | 'running'
  | 'awaiting'
  /** A warm CLI with no turn: idle, interrupted, or failed and about to be stopped. */
  | 'idle'

/** What a session manager is built with besides its core dependencies, by name. */
export interface SessionManagerOptions extends RunnerTools {
  /** What each turn consumed; absent in tests that do not look at consumption. */
  usage?: TurnUsageRecorder | null
  /** Prices status pushes' cost like list rows; absent in tests, where pushes carry none. */
  prices?: PriceCatalog | null
  /**
   * Notifications of requests and turn ends for an absent owner. Absent in tests, which notify
   * nobody; the daemon's routing exists before the WebSocket hub, which only fills its presence.
   */
  notifier?: ConversationNotifier | null
  /**
   * Where statuses, titles and moves are announced: the daemon's one bus (`composition.ts`).
   * Absent in tests that listen to nothing, which get a bus of their own.
   */
  events?: AppEvents
}

export class SessionManager {
  private readonly pool: RunnerPool
  private readonly cliGate: CliGate
  /** Steers the CLI has not acknowledged yet, by conversation: a turn can report idle before it does. */
  private readonly steering = new Map<string, Set<Deadline>>()
  /** Copied so tests can shorten them for one manager. */
  private readonly deadlines: DeliveryDeadlines = { ...DELIVERY_DEADLINES }
  private readonly queue: MessageQueue
  private readonly restoring = new Map<string, Promise<RestoreResult>>()
  private readonly compacting = new Set<string>()
  /** Runners whose agent was edited or turned off since they started: each stops as soon as nothing is lost. */
  private readonly outdated = new WeakSet<AgentRunner>()
  /** `conversation:reviewId` of approvals in flight: a double click would add the approval twice. */
  private readonly allowing = new Set<string>()
  private readonly turnCheckpoints: TurnCheckpoints
  private readonly moves: ProjectMoves
  private readonly delivery: MessageDelivery
  private readonly liveConfig: LiveConfig
  /** Set by `stopAll`: the daemon is going away, nothing new starts and stopped runners write nothing more. */
  private closing = false
  private readonly notifier: ConversationNotifier | null
  /** Prices status pushes' cost like list rows; the hub's snapshots read them too. */
  readonly prices: PriceCatalog | null
  private readonly events: AppEvents
  private readonly accounts: SessionAccounts
  private readonly contexts: RunnerContextFactory

  constructor(
    private readonly db: Db,
    private readonly log: EventLog,
    config: Config,
    private readonly registry: AgentRegistry,
    secrets: SecretStore,
    /** Every agent type's extra accounts: what a session's account resolves to. */
    accounts: AccountProviders,
    { usage = null, prices = null, notifier = null, events = new AppEvents(), ...tools }: SessionManagerOptions = {},
  ) {
    this.prices = prices
    this.notifier = notifier
    this.events = events
    this.cliGate = new CliGate(registry)
    this.accounts = new SessionAccounts(log, accounts)
    this.queue = new MessageQueue(db, log)
    this.pool = new RunnerPool(db, log, config, registry, usage, {
      isQuiescent: (conversationId) => this.isQuiescent(conversationId),
      assertOpen: () => this.assertOpen(),
      loadConversation: (conversationId) => this.loadConversation(conversationId),
      assertCliEnabled: (kind) => this.assertCliEnabled(kind),
      buildContext: (conversation, lease) => this.contexts.build(conversation, lease),
      expireQueue: (conversationId) => this.queue.expire(conversationId),
      broadcastStatus: (conversationId, status, warm) => this.broadcastStatus(conversationId, status, warm),
    })
    this.turnCheckpoints = new TurnCheckpoints(db, log, (conversationId) => this.workingDirectory(conversationId))
    this.delivery = new MessageDelivery(log, this.pool, this.turnCheckpoints, this.queue, {
      closing: () => this.closing,
      waitingForRestore: (conversation) => this.waitingForRestore(conversation),
      openCheckpoint: (conversation, messageId) => this.openCheckpoint(conversation, messageId),
      setStatus: (conversationId, status) => this.setStatus(conversationId, status),
      settleIdle: (conversationId) => this.settleIdle(conversationId),
    }, this.deadlines)
    this.liveConfig = new LiveConfig(db, log, this.pool, {
      loadConversation: (conversationId) => this.loadConversation(conversationId),
      isBusy: (conversationId) => this.isBusy(conversationId),
      setStatus: (conversationId, status) => this.setStatus(conversationId, status),
    })
    this.moves = new ProjectMoves(db, log, events, {
      canMove: (conversationId) => {
        const phase = this.phase(conversationId)
        return (phase === 'idle' || phase === 'cold') && !this.hasDetachedWork(conversationId)
      },
      stopRunner: (conversationId, options) => this.pool.stop(conversationId, options),
      queuePrompt: (conversationId, clientMessageId, text) => {
        this.queue.accept(conversationId, { clientMessageId, text, attachments: [], mentions: [], skills: [] }, 'queued')
      },
      flushQueue: (conversationId) => this.flushQueue(conversationId),
      broadcastStatus: (conversationId, status, warm) => this.broadcastStatus(conversationId, status, warm),
    })
    this.contexts = new RunnerContextFactory(db, log, config, registry, secrets, this.accounts, usage, {
      closing: () => this.closing,
      liveLease: (conversationId) => this.runners.get(conversationId)?.lease,
      delivering: (conversationId) => this.pendingDeliveries.get(conversationId)?.queueId,
      spoken: (conversationId) => this.queue.spoken(conversationId),
      setStatus: (conversationId, status) => this.setStatus(conversationId, status),
      setActivity: (conversationId, patch) => this.setActivity(conversationId, patch),
      notify: (conversationId, event) => notifyIfAway(this.db, this.notifier, conversationId, event),
      markEdited: (conversationId, path) => this.turnCheckpoints.markEdited(conversationId, path),
      closeCheckpoint: (conversationId) => this.turnCheckpoints.close(conversationId),
      adoptSuggestedTitle: (conversationId) => this.adoptSuggestedTitle(conversationId),
      stopAntigravityAccount: (accountId, exceptId) => this.stopAntigravityAccount(accountId, exceptId),
    }, tools)
  }

  /** Live runners, owned by the pool. */
  private get runners() {
    return this.pool.runners
  }

  /** Starts in progress, owned by the pool. */
  private get startingRunners() {
    return this.pool.starting
  }

  /** Conversations whose announced message has not reached the CLI yet, owned by the delivery. */
  private get pendingDeliveries() {
    return this.delivery.pending
  }

  /** At startup no conversations can legitimately run: runners died with the previous process. Leaving `running` would misrepresent state and block messages. */
  recoverInterrupted(): string[] {
    const interrupted = recoverInterrupted(this.db, this.log)
    this.queue.recover()
    return interrupted
  }

  private loadConversation(conversationId: string): ConversationRow {
    const row = this.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .get()
    if (!row) throw notFound('conversation_not_found', 'Conversation not found.')
    return row
  }

  /** Conversation working directory including worktrees. */
  workingDirectory(conversationId: string): string {
    return this.resolveCwd(this.loadConversation(conversationId))
  }

  /** Working directory: worktree when present, otherwise project root. */
  private resolveCwd(conversation: ConversationRow): string {
    return resolveConversationCwd(this.db, conversation)
  }

  private setStatus(conversationId: string, status: ConversationStatus): void {
    const managed = this.runners.get(conversationId)
    if (managed) managed.status = status

    this.db.update(conversations).set(statusPatch(status)).where(eq(conversations.id, conversationId)).run()
    if (status !== 'running' && status !== 'awaiting_input') clearTurnStop(this.db, conversationId)
    this.broadcastStatus(conversationId, status, this.isWarm(conversationId))

    // Turn just finished: the only point when queued messages can leave without
    // mixing into previous-turn context, and promised restarts can happen
    // without interrupting work.
    if (status === 'idle') detach(this.settleIdle(conversationId), 'queue flush after a turn')

    // Errored runners are irrecoverably dead: retaining them routes subsequent
    // messages to unusable processes. Stop to free capacity;
    // the next message resumes through a fresh session.
    if (status === 'error') detach(this.pool.stop(conversationId), 'stopping a failed runner')
  }

  /** Broadcasts status. Pass `warm` explicitly: stopping runners announces cold sessions while the map still contains warm entries. */
  private broadcastStatus(
    conversationId: string,
    status: ConversationStatus,
    warm: boolean,
  ): void {
    const update: StatusBroadcast = {
      conversationId,
      status,
      warm,
      background: warm ? this.backgroundCount(conversationId) : 0,
      loops: warm ? this.loopCount(conversationId) : 0,
      appliedConfig: warm ? this.appliedConfig(conversationId) : null,
      ...statusSnapshot(this.db, conversationId, this.prices),
    }
    this.events.status(update)
  }

  /** Records continuing detached work in three synchronized steps: memory read by status streams, conversation rows visible across processes and broadcasts notifying clients. Separating them risks divergence, already observed before database updates were added. Without in-memory runners, ignore events from vanished processes whose teardown resets already ran. */
  private setActivity(
    conversationId: string,
    patch: { background?: number; loops?: number },
  ): void {
    const managed = this.runners.get(conversationId)
    if (!managed) return

    if (patch.background !== undefined) managed.background = patch.background
    if (patch.loops !== undefined) managed.loops = patch.loops

    this.db
      .update(conversations)
      .set({ backgroundCount: managed.background, loopCount: managed.loops })
      .where(eq(conversations.id, conversationId))
      .run()

    // A CLI that starts has no turn yet, and may report its tasks before it is given the message that
    // woke it: `announce` has opened that turn and said so, which this must not take back.
    const announced = managed.status === 'idle' && this.pendingDeliveries.has(conversationId)
    this.broadcastStatus(conversationId, announced ? 'running' : managed.status, true)
    if (this.outdated.has(managed.runner)) detach(this.stopOutdated(conversationId), 'stopping an outdated runner')
  }

  /** Current number of background tasks for this conversation. */
  backgroundCount(conversationId: string): number {
    return this.runners.get(conversationId)?.background ?? 0
  }

  /** Current number of armed loops for this conversation. */
  loopCount(conversationId: string): number {
    return this.runners.get(conversationId)?.loops ?? 0
  }

  /** Configuration the CLI is actually running, null without a running CLI. May differ from stored settings between requests for changes unsupported live and turn-end restarts applying them. */
  appliedConfig(conversationId: string): AgentConfig | null {
    return this.runners.get(conversationId)?.runner.appliedConfig ?? null
  }

  /** Forks conversations at history points. `throughSeq` is the last retained event: native CLI state must resume at the same point, preventing display/memory disagreement (invariant I2). Returns native fork session IDs for new conversation rows. Callers create rows and copy journals. */
  async forkSession(conversationId: string, throughSeq: number): Promise<string> {
    const conversation = this.loadConversation(conversationId)
    const release = this.useCli(conversation.agent)
    try {
      if (!conversation.agentSessionId) {
        throw badRequest(
          'no_agent_session',
          'This conversation never started a session: there is nothing to fork.',
        )
      }

      // Cut points are CLI-specific (transcript entries, rollback turns…):
      // adapters calculate them from journals and consume them themselves.
      const adapter = this.registry.adapter(conversation.agent)
      return await adapter.fork(
        { agentSessionId: conversation.agentSessionId, cwd: this.resolveCwd(conversation) },
        adapter.forkCut(this.log, conversationId, throughSeq),
      )
    } finally {
      release()
    }
  }

  /** Same notification as runner events, for journal entries written elsewhere, such as an agent's MCP proposal posted by `AgentRequests`. */
  notifyRequest(conversationId: string, event: SillageEvent): void {
    detach(notifyIfAway(this.db, this.notifier, conversationId, event), 'notification of an absent user')
  }

  /** Rejects CLIs turned off with `[agents.<cli>] enabled = false`; see `CliGate.assertEnabled`. */
  assertCliEnabled(kind: AgentKind): void {
    this.cliGate.assertEnabled(kind)
  }

  /** Reserve the CLI synchronously before awaiting checkpoints/startup, when runner status can still be idle. */
  useCli(kind: AgentKind): () => void {
    return this.cliGate.use(kind)
  }

  /** Wait for turns, questions, background tasks and queued work; idle sessions resume on the new binary. */
  async prepareCliUpdate(kind: AgentKind): Promise<(() => void) | null> {
    return this.cliGate.prepareUpdate(
      kind,
      () => {
        const runners = [...this.runners].filter(([, managed]) => managed.runner.appliedConfig.agent === kind)
        if (runners.some(([id]) => !this.isQuiescent(id) || this.hasDetachedWork(id) || this.queue.has(id))) return null
        return runners.map(([id]) => id)
      },
      (ids) => Promise.all(ids.map((id) => this.pool.stop(id, { keepQueue: true }))),
    )
  }

  /** Whether a CLI process still runs for this conversation. */
  isWarm(conversationId: string): boolean {
    return this.runners.has(conversationId)
  }

  /** Conversations with running CLIs for new-socket snapshots. */
  warmConversationIds(): string[] {
    return [...this.runners.keys()]
  }

  private phase(conversationId: string): ConversationPhase {
    if (this.moves.isMoving(conversationId)) return 'moving'
    if (this.pendingDeliveries.has(conversationId) || this.steering.has(conversationId)) return 'delivering'
    if (this.startingRunners.has(conversationId)) return 'starting'
    const managed = this.runners.get(conversationId)
    if (!managed) return 'cold'
    if (managed.status === 'running') return 'running'
    if (managed.status === 'awaiting_input') return 'awaiting'
    return 'idle'
  }

  /** Background watches must wait behind human input, including a queued message and
   * a worktree move that has yet to reach the conversation row. */
  canWake(conversationId: string): boolean {
    const phase = this.phase(conversationId)
    return !this.closing && (phase === 'idle' || phase === 'cold') &&
      !this.moves.isPending(conversationId) && !this.compacting.has(conversationId) &&
      !this.restoring.has(conversationId) && !this.queue.hasPending(conversationId)
  }

  /** Whether messages sent now would not reach CLIs immediately: the CLI, or a hand-over to it, has control. */
  private isBusy(conversationId: string): boolean {
    const phase = this.phase(conversationId)
    return phase === 'moving' || phase === 'delivering' || phase === 'running' || phase === 'awaiting'
  }

  /** Work living in the CLI process beyond turns (dev servers, loops): stopping the process ends it. */
  private hasDetachedWork(conversationId: string): boolean {
    return this.pool.hasDetachedWork(conversationId)
  }

  /** Nothing would be lost by stopping this CLI now, apart from detached work, which callers weigh. */
  private isQuiescent(conversationId: string): boolean {
    return this.phase(conversationId) === 'idle'
  }

  /** On returning idle, apply pending restarts before flushing queues. Restarts call `setStatus('idle')` and reenter here; clear flags beforehand so reentry goes directly to queues and pending messages reach reconfigured runners. */
  private async settleIdle(conversationId: string): Promise<void> {
    if (this.steering.has(conversationId) || this.closing) return
    if (this.moves.isPending(conversationId)) {
      await this.moves.apply(conversationId)
      return
    }
    const managed = this.runners.get(conversationId)
    if (managed?.pendingRestart) {
      const reason = managed.pendingRestart
      managed.pendingRestart = null
      await this.liveConfig.restart(conversationId, reason)
      return
    }
    // What is queued then starts a process of the new definition, or is refused if there is none.
    if (managed && this.outdated.has(managed.runner)) await this.stopOutdated(conversationId)

    await this.flushQueue(conversationId)
  }

  private async stopOutdated(conversationId: string): Promise<void> {
    if (!this.isQuiescent(conversationId) || this.hasDetachedWork(conversationId)) return
    await this.pool.stop(conversationId, { keepQueue: true })
  }

  /** Agents request their own move during a turn; acknowledge it before stopping their MCP process. */
  async moveToProject(conversationId: string, userId: string, target: string, options?: MoveOptions) {
    return this.moves.moveToProject(conversationId, userId, target, options)
  }

  /** Also swept by the daemon after recovery and when detached work finishes. */
  async applyPendingProjectMoves(): Promise<void> {
    await this.moves.applyPending()
  }

  /** Sends the first queued message only. `runner.send` returns to `running`, so the next waits for another `turn.completed`. Sending everything together would merge messages into one turn, defeating queues. */
  private async flushQueue(conversationId: string): Promise<void> {
    // Turns may restart between status announcements and flushing: leave messages
    // queued until the next idle transition.
    if (this.isBusy(conversationId)) return

    const next = this.queue.next(conversationId)
    if (!next || this.closing) return
    const input = this.queue.take(next, 'preparing')
    try {
      const prepared = this.prepareSend(conversationId, input.mentions)
      try {
        this.delivery.announce(prepared.conversation, next.queueId, input.text, input.attachments, prepared.resolved, input.skills)
      } catch (err) {
        prepared.release()
        throw err
      }
      await this.delivery.deliver(prepared.conversation, next.queueId, prepared.release, input.text, input.attachments, prepared.resolved, input.skills)
    } catch (err) {
      this.queue.fail(conversationId, next.queueId)
      this.log.append(conversationId, err instanceof AgentStartError
        ? { type: 'error', code: err.code, message: err.message, recoverable: true }
        : {
            type: 'error',
            code: 'queued_message_failed',
            message: `The queued message could not be sent: ${
              err instanceof Error ? err.message : String(err)
            }`,
            recoverable: true,
          })
      // That message now waits for the user. No turn ran, so no turn end will come to send the
      // ones queued behind it: they stayed queued on an idle conversation, and the next message
      // typed went ahead of them.
      await this.flushQueue(conversationId)
    }
  }

  /** Reserve before steering so a simultaneous turn end cannot also send this entry. */
  async steerQueued(
    conversationId: string,
    queueId: string,
  ): Promise<'steered' | 'gone' | 'unavailable'> {
    this.assertOpen()
    const queued = this.queue.get(conversationId, queueId)
    if (!queued || queued.state !== 'queued') return 'gone'
    const managed = this.runners.get(conversationId)
    if (!managed) return 'unavailable'
    const entry = this.queue.take(queued, 'steering')
    let resolved: OutgoingMention[]
    try {
      resolved = this.resolveMentions(this.resolveCwd(this.loadConversation(conversationId)), entry.mentions)
    } catch (err) {
      this.queue.reject(conversationId, queueId)
      throw err
    }
    const steered = await this.deliverSteer(conversationId, queueId, () =>
      managed.runner.steer(entry.text, entry.attachments, resolved, entry.skills))
    return steered ? 'steered' : 'unavailable'
  }

  resumeQueued(conversationId: string, queueId: string, recoveryToken: string): boolean {
    this.assertOpen()
    const result = this.queue.resume(conversationId, queueId, recoveryToken)
    if (result === 'released') detach(this.flushQueue(conversationId), 'resumed message delivery')
    return result !== 'gone'
  }

  /** Removes queued messages before sending. */
  cancelQueued(conversationId: string, queueId: string): boolean {
    return this.queue.cancel(conversationId, queueId)
  }

  /** Home an extra account keeps for its CLI, undefined for the CLI's own sign-in; 404 for an account the person has not signed in. */
  accountHome(agent: AgentKind, userId: string, accountId: string | null): string | undefined {
    return this.accounts.home(agent, userId, accountId)
  }

  /** Catalog for the account the configuration names: plans differ in which models they list. */
  modelsFor(userId: string, config: AgentConfig) {
    return installedModels(this.registry.adapter(config.agent), this.accounts.catalogCredential(userId, config))
  }

  /** A disconnected account must not continue requests from another warm session. */
  async stopAntigravityAccount(accountId: string, exceptId?: string): Promise<void> {
    for (const [id, managed] of this.runners) {
      const config = managed.runner.appliedConfig
      if (id === exceptId || config.agent !== 'antigravity' || config.account !== accountId) continue
      await this.pool.stop(id)
      this.log.append(id, { type: 'session.ended', reason: 'interrupted' })
      this.setStatus(id, 'idle')
    }
  }

  /**
   * After a CLI's host sign-in was renewed: its idle processes on that sign-in are stopped so their
   * next turn starts on it. Claude 2.1.334 does reread stored credentials after a 401
   * (`recovered_from_disk`), but a CLI that already gave up on its session may not, and a resume
   * costs nothing. Busy ones keep running, as `releaseRunner` decides; a turn they fail is resent
   * by the user.
   */
  async releaseHostRunners(agent: AgentKind): Promise<void> {
    for (const [id, managed] of [...this.runners]) {
      const config = managed.runner.appliedConfig
      if (config.agent !== agent || configAccount(config)) continue
      await this.releaseRunner(id).catch(() => false)
    }
  }

  /**
   * After an added agent was edited or turned off: its idle processes are stopped, and the next
   * message starts what the agent has become. The others finish what they do, turn and background
   * work alike, on the definition they started with, then stop.
   */
  async releaseAgent(agent: AgentKind): Promise<void> {
    const concerned = [...this.runners].filter(([, { runner }]) => runner.appliedConfig.agent === agent)
    for (const [, { runner }] of concerned) this.outdated.add(runner)
    await Promise.all(concerned.map(([id]) => this.stopOutdated(id)))
  }

  /** Whether a process started before the last `releaseAgent` still runs: the files of what the agent was are in use. */
  runsOutdated(agent: AgentKind): boolean {
    return [...this.runners.values()].some(({ runner }) => runner.appliedConfig.agent === agent && this.outdated.has(runner))
  }

  /**
   * Imports through the same event translator as live sessions, preserving tool metadata. The
   * history is journaled as an import, not as live work (`HistoryImport`): an old turn end
   * notifies nobody, and an old usage limit schedules no resume. A failed import leaves what the
   * runner still held unwritten; the caller removes the conversation anyway.
   */
  async importNativeHistory(conversation: ConversationRow): Promise<void> {
    const release = this.useCli(conversation.agent)
    try {
      const adapter = this.registry.adapter(conversation.agent)
      // Same binary as a launch would take (`RunnerPool.start`).
      await adapter.cli.status()
      const { context, history } = this.contexts.buildImport(conversation)
      const runner = adapter.createRunner(context)
      if (!runner.importHistory) throw new Error('This CLI does not support history import.')
      try { await runner.importHistory() } finally { await runner.stop() }
      history.finish()
    } finally {
      release()
    }
  }

  /** Resolves client mentions to absolute paths within working directories. Reject escaping `../` rather than truncate so agents never receive files different from those named. */
  private resolveMentions(cwd: string, relativePaths: string[]): OutgoingMention[] {
    return relativePaths.map((relativePath) => resolveMention(cwd, relativePath))
  }

  /** Steers current turns instead of opening new ones. False for unsupported CLIs, stopped sessions or turns finishing before clicks. Callers explain rather than silently queue: these actions have different outcomes. */
  async steer(
    conversationId: string,
    clientMessageId: string,
    text: string,
    attachments: OutgoingAttachment[] = [],
    mentions: string[] = [],
    skills: string[] = [],
    options: SteerOptions = {},
    voice = false,
  ): Promise<boolean> {
    this.assertOpen()
    const input = { clientMessageId, text, attachments, mentions, skills, ...(voice ? { voice } : {}) }
    if (hasMessageReceipt(this.db, conversationId, clientMessageId, identity(input))) return true
    const managed = this.runners.get(conversationId)
    if (!managed) return false
    const conversation = this.loadConversation(conversationId)
    const resolved = this.resolveMentions(this.resolveCwd(conversation), mentions)
    const queueId = this.queue.accept(conversationId, input, 'steering')
    return this.deliverSteer(conversationId, queueId, () =>
      managed.runner.steer(text, attachments, resolved, skills, options))
  }

  private async deliverSteer(conversationId: string, queueId: string, send: () => Promise<boolean>): Promise<boolean> {
    const deadline = new Deadline(this.deadlines, this.deadlines.steerMs, 'acknowledge the message')
    const steers = this.steering.get(conversationId) ?? new Set<Deadline>()
    steers.add(deadline)
    this.steering.set(conversationId, steers)
    try {
      const steered = await deadline.race(send())
      if (this.closing) return steered
      if (steered) {
        this.queue.finish(conversationId, queueId, 'steered')
        this.pool.touch(conversationId)
      } else this.queue.reject(conversationId, queueId)
      return steered
    } catch (err) {
      if (!this.closing) this.queue.fail(conversationId, queueId)
      // The turn goes on: unlike a hand-over, a steer left unanswered says nothing of the turn the
      // CLI may still be running, which Stop can end. The message waits for the user's decision.
      // A 4xx, final: clients retry a 5xx, and the retry would find the receipt and say accepted.
      if (err instanceof DeliveryTimeout) {
        throw conflict('steer_timeout', `${err.message} It waits in the queue, to send again or remove.`, { seconds: err.seconds })
      }
      throw err
    } finally {
      deadline.clear()
      steers.delete(deadline)
      if (steers.size === 0 && this.steering.get(conversationId) === steers) {
        this.steering.delete(conversationId)
        // Messages sent during the steer were queued behind it. Cold counts too: with the CLI
        // stopped meanwhile, no turn end would ever send them.
        const phase = this.phase(conversationId)
        if (!this.closing && (phase === 'idle' || phase === 'cold')) detach(this.settleIdle(conversationId), 'queue flush after a steer')
      }
    }
  }

  async sendMessage(
    conversationId: string,
    clientMessageId: string,
    text: string,
    attachments: OutgoingAttachment[] = [],
    mentions: string[] = [],
    skills: string[] = [],
    voice = false,
  ): Promise<void> {
    this.assertOpen()
    if (this.moves.isPending(conversationId)) await this.moves.apply(conversationId)
    const input = { clientMessageId, text, attachments, mentions, skills, ...(voice ? { voice } : {}) }
    if (hasMessageReceipt(this.db, conversationId, clientMessageId, identity(input))) return
    if (this.isBusy(conversationId) || this.moves.isPending(conversationId)) {
      this.queue.accept(conversationId, input, 'queued')
      this.pool.touch(conversationId)
      return
    }

    const prepared = this.prepareSend(conversationId, mentions)
    let queueId: string | undefined
    try {
      queueId = this.queue.accept(conversationId, input, 'preparing')
      this.delivery.announce(prepared.conversation, queueId, text, attachments, prepared.resolved, skills)
    } catch (err) {
      prepared.release()
      if (queueId) this.queue.reject(conversationId, queueId)
      throw err
    }
    // A cold CLI can take seconds on Windows; acceptance and the payload are durable before this reply.
    detach(this.delivery.deliver(prepared.conversation, queueId, prepared.release, text, attachments, prepared.resolved, skills), 'message delivery')
  }

  /** Synchronous part of a send: the conversation, the CLI lock and the mentions. Invalid mentions must reject sends rather than leave launched sessions with lost messages. */
  private prepareSend(conversationId: string, mentions: string[]): { conversation: ConversationRow; release: () => void; resolved: OutgoingMention[] } {
    const conversation = this.loadConversation(conversationId)
    // Whoever sends, Sillage itself included: refused here, nothing is written in a conversation only a newer version can go on with.
    readStoredConfig('conversation', conversation.config)
    const release = this.useCli(conversation.agent)
    try {
      return { conversation, release, resolved: this.resolveMentions(this.resolveCwd(conversation), mentions) }
    } catch (err) {
      release()
      throw err
    }
  }

  /** Captures pre-turn workspace state when enabled; see `TurnCheckpoints.open`. A method of its own so tests can hold a delivery between the CLI start and the hand-over. */
  private async openCheckpoint(conversation: ConversationRow, messageId: string): Promise<void> {
    await this.turnCheckpoints.open(conversation, messageId)
  }

  /**
   * Restores the workspace to its state before a turn, or with `undo` puts it back as it was just
   * before the turn's last restoration. Either way the current state is captured first: a
   * restoration rewrites the whole directory, including work made since by the user or another
   * session, and nothing else would keep it. Refused during an active turn, which would race the
   * agent's writes, and serialized with Git tab actions on the same repository. The agent still
   * remembers the turn; the adjacent fork actions also rewind the conversation's context.
   */
  async restoreCheckpoint(
    conversationId: string,
    key: string,
    options: { undo?: boolean } = {},
  ): Promise<RestoreResult> {
    if (checkpointBeforeProjectMove(this.db, conversationId, key)) throw conflict('checkpoint_previous_project', 'This checkpoint belongs to the previous project and cannot be restored here.')
    if (this.isBusy(conversationId)) {
      throw conflict(
        'conversation_busy',
        'A turn is in progress: wait for it to finish before restoring the workspace.',
      )
    }
    const cwd = this.workingDirectory(conversationId)
    const target = canonicalMainFolder(cwd)
    const active = new Set([
      ...this.runners.keys(), ...this.pendingDeliveries.keys(), ...this.startingRunners.keys(), ...this.compacting,
    ])
    for (const id of active) {
      const activeTurn = this.isBusy(id) || this.startingRunners.has(id) || this.compacting.has(id)
      if (!activeTurn && !this.hasDetachedWork(id) && this.runners.get(id)?.closing === undefined) continue
      const folders = this.turnFolders(this.loadConversation(id))
      if (folders.some(other => isUnder(target, other) || isUnder(other, target))) {
        throw conflict('checkpoint_workspace_busy', 'This workspace overlaps active session work.')
      }
    }
    if (this.overlappingRestores(target).length > 0) {
      throw conflict('checkpoint_restore_in_progress', 'A checkpoint is being restored in this workspace.')
    }

    // Admission and reservation are synchronous. New deliveries see the reservation before any
    // Git operation can yield, and keep their pending status until it clears.
    const restore = this.turnCheckpoints.restore(cwd, conversationId, key, options)
    this.restoring.set(target, restore)
    try {
      return await restore
    } finally {
      this.restoring.delete(target)
    }
  }

  private overlappingRestores(target: string): Promise<RestoreResult>[] {
    return [...this.restoring].filter(([cwd]) => isUnder(target, cwd) || isUnder(cwd, target)).map(([, restore]) => restore)
  }

  private turnFolders(conversation: ConversationRow): string[] {
    const configured = canonicalMainFolder(this.resolveCwd(conversation))
    const running = this.runners.get(conversation.id)?.cwd
    return running && running !== configured ? [configured, running] : [configured]
  }

  private waitingForRestore(conversation: ConversationRow): Promise<unknown> | undefined {
    if (this.restoring.size === 0) return undefined
    const overlaps = this.turnFolders(conversation).flatMap(folder => this.overlappingRestores(folder))
    if (overlaps.length) return Promise.allSettled(overlaps)
  }

  /** Gives forks source snapshots so copied journal markers resolve. */
  async inheritCheckpoints(fromId: string, toId: string): Promise<void> {
    await this.turnCheckpoints.inherit(fromId, toId)
  }

  /** Removes deleted/archived conversation snapshots without blocking. */
  async dropCheckpoints(conversationId: string): Promise<void> {
    await this.turnCheckpoints.drop(conversationId)
  }

  /** Compacts conversation context. Restart cold runners because compaction requires loaded sessions and the next message would resume them anyway. */
  async compact(conversationId: string, stillAllowed?: () => boolean): Promise<boolean> {
    if (this.isBusy(conversationId) || this.compacting.has(conversationId)) {
      throw conflict(
        'conversation_busy',
        'A turn is in progress: wait for it to finish before compacting.',
      )
    }

    const conversation = this.loadConversation(conversationId)
    const release = this.useCli(conversation.agent)
    this.compacting.add(conversationId)
    try {
      const restore = this.waitingForRestore(conversation)
      if (restore) await restore
      const runner = await this.pool.ensure(conversation)
      // Waking a cold runner can take long enough for a link to lose access.
      if (stillAllowed && !stillAllowed()) return false
      const compacted = await runner.compact()
      if (compacted) this.pool.touch(conversationId)
      return compacted
    } finally {
      this.compacting.delete(conversationId)
      release()
    }
  }

  /**
   * Answers a side question from the conversation's context without touching its thread (see
   * `AgentRunner.askSideQuestion`), during a turn too. Like compaction, a cold conversation is
   * resumed: the question is about work the CLI holds, and the next message would resume it
   * anyway. A conversation that never reached its CLI has nothing to answer from.
   */
  async askSideQuestion(conversationId: string, question: string, history: SideExchange[], signal: AbortSignal, check?: () => void): Promise<string> {
    this.assertOpen()
    const conversation = this.loadConversation(conversationId)
    // Held from here: the binary whose version decides must not be replaced meanwhile.
    const release = this.useCli(conversation.agent)
    try {
      // The installed release decides, as on the screen that offered the question: OpenCode 1.x
      // has none.
      if (!(await installedCapabilities(this.registry.adapter(conversation.agent))).sideQuestion) {
        throw badRequest('side_question_unsupported', 'This CLI cannot answer a side question without adding it to the conversation.')
      }
      if (!conversation.agentSessionId) throw noSideContext()
      const restore = this.waitingForRestore(conversation)
      if (restore) await restore
      signal.throwIfAborted()
      check?.()
      const runner = await this.pool.ensure(conversation)
      signal.throwIfAborted()
      check?.()
      this.pool.touch(conversationId)
      const answer = await runner.askSideQuestion?.(question, { history, signal })
      if (answer === null || answer === undefined) throw noSideContext()
      return answer
    } finally {
      release()
    }
  }

  /** An active goal can start turns without another message. Only an explicit user action can resume it. */
  async threadGoal(conversationId: string, body: ThreadGoalBody): Promise<ThreadGoalDto | null> {
    this.assertOpen()
    const conversation = this.loadConversation(conversationId)
    if (!conversation.agentSessionId) throw badRequest('goal_no_thread', 'Start the conversation before setting a goal.')
    const release = this.useCli(conversation.agent)
    try {
      const unsupported = () => badRequest('goal_unsupported', 'This session does not support goal controls.')
      if (conversation.welcome || conversation.benchmarkId || conversation.scheduleId ||
          !(await installedCapabilities(this.registry.adapter(conversation.agent))).threadGoal) throw unsupported()
      const restore = this.waitingForRestore(conversation)
      if (restore) await restore
      const runner = await this.pool.ensure(conversation)
      this.pool.touch(conversationId)
      if (!runner.threadGoal) throw unsupported()
      return await runner.threadGoal(body)
    } finally {
      release()
    }
  }

  /** Stops background conversation work. Unlike compaction, do not restart cold runners: background work dies with CLI processes, leaving nothing to stop. */
  async stopBackgroundTask(conversationId: string, taskId: string): Promise<boolean> {
    const managed = this.runners.get(conversationId)
    if (!managed) return false
    return managed.runner.stopBackgroundTask(taskId)
  }

  /**
   * Allows once an action the automatic review denied, then has the agent retry it. The CLI call
   * only adds the approval to the thread's history (see the runner), so a message follows: sent
   * now when the session is idle, queued behind the turn otherwise, where the agent may already
   * have read the approval and acted on it. A cold session is resumed: the denial stays allowable
   * while the conversation keeps the thread it came from, and only once.
   */
  async allowDeniedAction(conversationId: string, reviewId: string): Promise<void> {
    this.assertOpen()
    const key = `${conversationId}:${reviewId}`
    if (this.allowing.has(key)) throw conflict('auto_review_already_allowed', 'This action is already allowed.')
    this.allowing.add(key)
    try {
      const conversation = this.loadConversation(conversationId)
      const notices = this.log.latest(conversationId, ['agent.notice'], 5000)
      const ofReview = (code: string) => notices.find(({ event }) => event.type === 'agent.notice' && event.code === code
        && (event.details as { reviewId?: unknown } | undefined)?.reviewId === reviewId)?.event
      if (ofReview(AUTO_REVIEW_ALLOWED_NOTICE)) throw conflict('auto_review_already_allowed', 'This action is already allowed.')
      const denial = ofReview(AUTO_REVIEW_DENIED_NOTICE)
      if (denial?.type !== 'agent.notice') throw notFound('auto_review_denial_not_found', 'No denied action with this review in the conversation.')
      if ((denial.details as { threadId?: unknown }).threadId !== conversation.agentSessionId) {
        throw conflict('auto_review_thread_changed', 'The session no longer runs the thread where this action was denied.')
      }
      const release = this.useCli(conversation.agent)
      try {
        const restore = this.waitingForRestore(conversation)
        if (restore) await restore
        const runner = await this.pool.ensure(conversation)
        this.pool.touch(conversationId)
        if (!(await runner.allowDeniedAction?.(denial.details))) {
          throw badRequest('auto_review_allow_unsupported', 'This session cannot allow the denied action.')
        }
      } finally {
        release()
      }
      this.log.append(conversationId, {
        type: 'agent.notice',
        code: AUTO_REVIEW_ALLOWED_NOTICE,
        message: 'The user allowed an action the automatic review denied.',
        level: 'info',
        details: { reviewId },
      })
      await this.sendMessage(conversationId, randomUUID(), ALLOWED_ACTION_MESSAGE)
    } finally {
      this.allowing.delete(key)
    }
  }

  /** Reads a background shell's tail without waking anything: a cold runner has no task left. */
  async readBackgroundTaskOutput(conversationId: string, taskId: string): Promise<BackgroundTaskOutput | null> {
    const managed = this.runners.get(conversationId)
    if (!managed?.runner.readBackgroundTaskOutput) return null
    return managed.runner.readBackgroundTaskOutput(taskId)
  }

  /** Match crash recovery. A cold start or a steer can keep the phase at 'delivering'
   * even after Stop has ended the turn, and can hide a pending question as well. */
  private activeTurn(conversationId: string): 'running' | 'awaiting_input' | null {
    const status = this.db.select({ status: conversations.status }).from(conversations)
      .where(eq(conversations.id, conversationId)).get()?.status
    return status === 'running' || status === 'awaiting_input' ? status : null
  }

  async interrupt(conversationId: string): Promise<void> {
    if (this.activeTurn(conversationId)) recordTurnStop(this.db, conversationId)
    if (this.delivery.cancel(conversationId, 'interrupt')) {
      // Idle now, though the queue waits for `deliver` to let go of the conversation.
      this.setStatus(conversationId, 'idle')
      return
    }
    const managed = this.runners.get(conversationId)
    if (!managed) {
      // No CLI to answer with a `turn.completed`: a turn left open in the journal would keep Stop
      // visible and apparently ineffective. Runners close their turns, and a death journals
      // `session.ended`, but not in every case (card 329): the turn `announce` opened when a Stop
      // reached the runner before the CLI reported its turn (OpenCode's busy event, an ACP CLI
      // restarted in `send`), then the idle runner was reaped; a death whose `session.ended` could
      // not be written (`journalDeath` only logs); main-thread text the ACP base journals with no
      // turn open (Antigravity opens no turn for it).
      closeOpenTurn(this.log, conversationId, 'interrupted')
      this.setStatus(conversationId, 'idle')
      return
    }
    try {
      await managed.runner.interrupt()
    } catch (err) {
      // A CLI that is already gone rejects the interrupt (Claude SDK: "Query closed before response
      // received"). Stop is still honoured: drop the runner and close the turn ourselves, since a
      // stopped runner journals no end for its turn (see `terminate`).
      subsystemLogger('sessions', { conversationId }).warn({ err }, 'interrupt failed, stopping the runner')
      await this.pool.stop(conversationId)
      closeOpenTurn(this.log, conversationId, 'interrupted')
      this.setStatus(conversationId, 'idle')
    }
  }

  /** Permanently stops unwatched conversations: turn, process, background work and loops. `interrupt` alone leaves CLI-hosted work alive indefinitely, unsuitable for overlong scheduled runs. */
  async terminate(conversationId: string): Promise<void> {
    if (this.activeTurn(conversationId)) recordTurnStop(this.db, conversationId)
    // A CLI still starting has no turn to interrupt: stopping it is enough, and `deliver` will not hand it the message.
    const starting = this.delivery.cancel(conversationId, 'terminate')
    const managed = this.runners.get(conversationId)
    if (managed && starting) {
      expireOpenPrompts(this.log, conversationId)
      await this.pool.stop(conversationId)
    } else if (managed) {
      await managed.runner.interrupt().catch(() => undefined)
      expireOpenPrompts(this.log, conversationId)
      await this.pool.stop(conversationId)
    }
    // Stopped, the CLI will never acknowledge a hand-over or a steer still pending: one that never
    // answered would otherwise hold the conversation until its deadline.
    this.delivery.abort(conversationId)
    for (const steer of this.steering.get(conversationId) ?? []) steer.abort()
    // A stopped CLI says nothing more, and `stop()` journals no end for the turn it cuts: the
    // thread kept its activity indicator on a conversation marked interrupted. Checked on every
    // runner's fixture for card 329 (interrupt, then stop, as above): OpenCode 1.x and 2.x, Grok,
    // Copilot and Antigravity leave the turn open; Codex closes it only when its `turn/completed`
    // came before the answer to `turn/interrupt`; Claude closes it after `stop()` returns, with its
    // `result` or `session.ended`, dropped once a successor holds the conversation or the daemon
    // stops.
    closeOpenTurn(this.log, conversationId, 'interrupted')
    // CLIs may die before announcing turn completion.
    const { status } = this.loadConversation(conversationId)
    if (status === 'running' || status === 'awaiting_input') this.setStatus(conversationId, 'interrupted')
  }

  resolvePermission(conversationId: string, requestId: string, decision: PermissionDecision): boolean {
    const managed = this.runners.get(conversationId)
    if (!managed) return false
    const resolved = managed.runner.resolvePermission(requestId, decision)
    if (resolved) this.pool.touch(conversationId)
    return resolved
  }

  async answerQuestion(conversationId: string, requestId: string, answer: QuestionAnswer): Promise<boolean> {
    const managed = this.runners.get(conversationId)
    if (!managed) return false
    const answered = await managed.runner.answerQuestion(requestId, answer)
    if (answered) this.pool.touch(conversationId)
    return answered
  }

  resolveElicitation(
    conversationId: string,
    requestId: string,
    answer: ElicitationAnswer,
  ): boolean {
    const managed = this.runners.get(conversationId)
    if (!managed) return false
    const resolved = managed.runner.resolveElicitation(requestId, answer)
    if (resolved) this.pool.touch(conversationId)
    return resolved
  }

  reviewPlan(conversationId: string, requestId: string, review: PlanReview): boolean {
    const managed = this.runners.get(conversationId)
    if (!managed) return false
    const reviewed = managed.runner.reviewPlan(requestId, review)
    if (reviewed) this.pool.touch(conversationId)
    return reviewed
  }

  /** Native summaries are a fallback; explicit human and agent titles take precedence. */
  private async adoptSuggestedTitle(conversationId: string): Promise<void> {
    const managed = this.runners.get(conversationId)
    if (!managed) return

    const conversation = this.db
      .select({ title: conversations.title, titleSetByUser: conversations.titleSetByUser, titleSetByAgent: conversations.titleSetByAgent })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .get()
    if (!conversation || conversation.titleSetByUser || conversation.titleSetByAgent) return

    const title = await managed.runner.suggestedTitle()
    if (!title || title === conversation.title) return

    adoptSessionTitle(this.db, this.events, conversationId, title, 'cli')
  }

  /** Applies reread database configuration; see `LiveConfig.reload`. */
  async reloadConfig(conversationId: string): Promise<void> {
    await this.liveConfig.reload(conversationId)
  }

  /** Retries one failed MCP server in an open session; see `LiveConfig.reconnectMcpServer`. */
  async reconnectMcpServer(conversationId: string, name: string): Promise<boolean> {
    return this.liveConfig.reconnectMcpServer(conversationId, name)
  }

  /** Back to the configured model after a refusal; a closed session has nothing to leave, its next start uses that model. */
  async leaveModelFallback(conversationId: string): Promise<void> {
    await this.runners.get(conversationId)?.runner.leaveModelFallback?.()
  }

  /** Sillage's own MCP server says that this session's agent started it. */
  sillageToolsStarted(conversationId: string): void {
    this.runners.get(conversationId)?.runner.sillageToolsStarted?.()
  }

  /** Whether the `gh` of this agent's sessions takes its token from the account's Git access. */
  ghGetsToken(agent: AgentKind): boolean {
    return this.registry.adapter(agent).ghReceivesToken?.() ?? ghReceivesSillageToken(agent)
  }

  /** Why a session of this agent cut by a restart waits for its owner; null when it can resume by itself. */
  resumeHold(agent: AgentKind): RestartResumeReason | null {
    return this.registry.adapter(agent).resumeHold?.() ?? null
  }

  /** Reloads skills in affected open sessions; see `LiveConfig.reloadSkillLibrary`. */
  reloadSkillLibrary(projectId: string | null): void {
    this.liveConfig.reloadSkillLibrary(projectId)
  }

  /** Reapplies configuration in open sessions using an edited or deleted registry server; see `LiveConfig.reloadMcpServer`. */
  reloadMcpServer(serverId: string, formerProjectId: string | null = null): void {
    this.liveConfig.reloadMcpServer(serverId, formerProjectId)
  }

  /** Stops running conversation runners and reports release. Transcript resynchronization needs this because warm context ignores external CLI turns, while resume loads complete files. Refuse active turns: although callers check before reading, turns may start meanwhile; interruption loses work and adds `[Request interrupted by user]` messages later reimported. Live activity takes precedence. Detached work too: between turns a CLI hosting background shells or monitors looks idle, and stopping it killed a release build mid-run when the owner merely opened the thread. The import waits for an opening without such work. */
  async releaseRunner(conversationId: string): Promise<boolean> {
    if (this.isBusy(conversationId) || this.phase(conversationId) === 'starting') return false
    if (this.hasDetachedWork(conversationId)) return false

    await this.pool.stop(conversationId)
    return true
  }

  /**
   * Daemon shutdown. Each turn in progress is closed in the journal and marked interrupted here,
   * as restart recovery would, rather than left to a race: a runner unwinding after `stop` could
   * mark its conversation idle before the process exited, and the interrupted turn then escaped
   * recovery, schedules and benchmarks. One runner failing to stop does not keep the others alive.
   */
  async stopAll(): Promise<void> {
    this.closing = true
    // A delivery waiting for its CLI has no runner in the map yet, but its turn is open all the same.
    for (const conversationId of new Set([...this.runners.keys(), ...this.pendingDeliveries.keys()])) {
      try {
        const delivery = this.pendingDeliveries.get(conversationId)
        // A CLI that comes up after this snapshot is stopped by `deliver` instead of receiving the message.
        if (delivery && !delivery.handing) delivery.cancel = 'shutdown'
        const status = this.activeTurn(conversationId)
        if (!status) continue
        closeInterruptedTurn(this.db, this.log, conversationId, 'The daemon stopped during this conversation. The agent was interrupted.', status === 'awaiting_input')
        const managed = this.runners.get(conversationId)
        if (managed) managed.status = 'interrupted'
      } catch (err) {
        subsystemLogger('sessions', { conversationId }).error({ err }, 'closing the turn failed')
      }
    }
    await Promise.allSettled([...this.runners.keys()].map((id) => this.pool.stop(id, { keepQueue: true })))
  }

  private assertOpen(): void {
    if (this.closing) throw new DomainError('server_stopping', 'Sillage is stopping: send again once it is back.', { status: 503 })
  }

  activeCount(): number {
    return this.runners.size
  }
}

/**
 * The user's message after an approval. The approval Codex adds names the exact action; this only
 * asks the agent to act on it, in the user's voice, which the reviewer also weighs.
 */
const ALLOWED_ACTION_MESSAGE = 'I allowed the action the automatic review denied. Go ahead with it.'

/** No native session yet (no turn ever ran), or a CLI version without the call (OpenCode 1.x). */
function noSideContext(): DomainError {
  return conflict('side_question_unavailable', 'This session cannot answer a side question yet: it has no conversation with its CLI, or this CLI version does not offer it.')
}

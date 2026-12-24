import { createHash, randomUUID } from 'node:crypto'
import { and, eq, isNull, lte, notExists, or } from 'drizzle-orm'
import { conversations, messageDeliveries, projects, pullRequestWatches as watches, usageLimitResumes, type Db, type PullRequestWatchRow as Watch } from '@sillage/db'
import {
  conversationPath, findSessionMarkers, tryParseAgentConfig, type JournalEntry, type PullRequestEvent, type PullRequestHistoryItem,
  type PullRequestProjectDto, type PullRequestWatchAction, type PullRequestWatchIssue,
} from '@sillage/protocol'
import { GitHubError, type FetchLike } from '../git-credentials/github-client.js'
import { conflict } from '../errors.js'
import type { ListEvents } from '../events/app-events.js'
import type { EventLog } from '../events/event-log.js'
import type { GitCredentialStore } from '../git-credentials/store.js'
import { mapLimited } from '../lifecycle/map-limited.js'
import { PeriodicTask } from '../lifecycle/periodic-task.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import type { Notifications } from '../notifications/dispatcher.js'
import { findReadableProject, requireReadableProject } from '../projects/access.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { cleanWorkspace, originRepo, pullIdentity, pullUrl, pullWorkspace, PullDiscovery } from './discovery.js'
import { GitHubPulls, ReviewCache, type PullClient, type PullRead } from './github.js'
import { canMerge, corrective, observePull, wakeMessage, type Progress } from './policy.js'
import { changeWatch, progressOf, saveWatch, startWatch, updateWatchSettings, watchEnabled, watchSettings } from './store.js'

const POLL = 120_000
const ATTEMPTS = 3

interface Options {
  fetcher?: FetchLike
  events?: ListEvents
  logger?: Logger
  /** Lets the service tests control individual GitHub responses and races. */
  client?: (watch: Watch, signal: AbortSignal) => PullClient | null
}

export class PullRequestWatchService {
  private readonly loop: PeriodicTask
  private readonly discovery = new PullDiscovery()
  private readonly cache: ReviewCache
  private readonly logger: Logger
  private readonly limitedUntil = new Map<string, number>()
  private unsubscribe?: () => void

  constructor(
    private readonly db: Db,
    private readonly log: Pick<EventLog, 'subscribeAll'>,
    private readonly sessions: Pick<SessionManager, 'canWake' | 'sendMessage'>,
    private readonly credentials: Pick<GitCredentialStore, 'resolve'>,
    private readonly notifications: Pick<Notifications, 'dispatch'>,
    private readonly options: Options = {},
  ) {
    this.logger = options.logger ?? subsystemLogger('pull-requests')
    this.cache = new ReviewCache(options.fetcher ?? fetch)
    this.loop = new PeriodicTask({
      name: 'pull request watches', logger: this.logger, first: 'start', everyMs: 15_000,
      run: (signal) => this.pass(signal, Date.now()),
    })
  }

  start() {
    this.unsubscribe ??= this.log.subscribeAll((entry) => this.observe(entry))
    this.loop.start()
  }

  stop() {
    this.unsubscribe?.()
    return this.loop.stop()
  }

  tick(now = Date.now()) {
    return this.loop.tick((signal) => this.pass(signal, now))
  }

  private credential(userId: string) {
    try {
      return this.credentials.resolve(userId, 'github.com')
    } catch {
      // An unreadable key should leave the project controls available to fix access.
      this.logger.warn({ userId }, 'could not read GitHub credentials for pull requests')
      return undefined
    }
  }

  async project(projectId: string, userId: string): Promise<PullRequestProjectDto> {
    const project = requireReadableProject(this.db, projectId, userId, { archived: 'include' })
    return {
      repo: await originRepo(project.workspacePath), connected: !!this.credential(userId),
      settings: watchSettings(this.db, projectId),
    }
  }

  updateSettings(projectId: string, userId: string, input: unknown) {
    const settings = updateWatchSettings(this.db, projectId, userId, input)
    this.options.events?.listsChanged({ reach: 'shared', kinds: ['pullRequestPolicies'] })
    return settings
  }

  switchedOff(userId: string) {
    const active = this.db.select().from(watches).where(and(eq(watches.userId, userId), eq(watches.state, 'active'))).all()
    for (const row of active) {
      saveWatch(this.db, row, { state: 'paused', issue: 'disabled' }, progressOf(row),
        { action: 'paused', at: Date.now(), issue: 'disabled' })
    }
    if (active.length) this.changed(userId)
  }

  private changed(userId: string) {
    this.options.events?.listsChanged({ reach: 'personal', userId, kinds: ['pullRequestWatches'] })
  }

  async watch(projectId: string, conversationId: string, userId: string, url: string) {
    const project = requireReadableProject(this.db, projectId, userId, { archived: 'refuse' })
    if (await originRepo(project.workspacePath) !== pullIdentity(url).repo) {
      throw conflict('pr_watch_repo', 'Use a pull request in this project’s GitHub origin.')
    }
    if (this.conversation(conversationId)?.projectId !== projectId) throw conflict('pr_watch_repo', 'Use a conversation in this project.')
    const row = startWatch(this.db, conversationId, userId, url)
    if (!row) throw conflict('pr_watch_disabled', 'Pull request watches are disabled.')
    this.changed(userId)
    if (this.loop.started) this.loop.kick()
    return row.id
  }

  change(id: string, userId: string, action: PullRequestWatchAction, conversationId?: string) {
    changeWatch(this.db, id, userId, action, conversationId)
    this.changed(userId)
    if (action === 'resume' && this.loop.started) this.loop.kick()
  }

  /** Only record the candidate on the journal's synchronous path. Git and forge verification
   * happen on the same durable pass as manual watches, even after an immediate restart. */
  observe(entry: JournalEntry) {
    try {
      const match = this.discovery.observe(entry)
      if (!match) return
      const conversation = this.conversation(entry.conversationId)
      if (!conversation?.projectId || conversation.archivedAt !== null) return
      const row = startWatch(this.db, entry.conversationId, conversation.userId, match.url, match)
      if (row) this.changed(row.userId)
      if (row && this.loop.started) this.loop.kick()
    } catch (err) {
      this.logger.warn({ err, conversation: entry.conversationId }, 'could not register a pull request')
    }
  }

  private conversation(id: string) {
    return this.db.select().from(conversations).where(eq(conversations.id, id)).get()
  }

  private client(row: Watch, signal: AbortSignal) {
    if (this.options.client) {
      const client = this.options.client(row, signal)
      return client ? { client, key: row.userId, valid: () => true } : null
    }
    const credential = this.credential(row.userId)
    if (!credential) return null
    const key = createHash('sha256').update(row.userId).update(credential.token).digest('hex')
    return {
      client: new GitHubPulls(credential.token, row.repo, this.cache.forAccount(key, signal)),
      key,
      valid: () => this.credential(row.userId)?.token === credential.token,
    }
  }

  private async pass(signal: AbortSignal, now: number) {
    // Do not load paused histories on every tick. A paused watch still has to release its
    // exclusive claim if the session moved or either side was archived.
    const live = this.db.select({ id: conversations.id }).from(conversations)
      .innerJoin(projects, eq(projects.id, conversations.projectId)).where(and(
        eq(conversations.id, watches.conversationId), eq(conversations.userId, watches.userId),
        eq(projects.id, watches.projectId), isNull(conversations.archivedAt), isNull(projects.archivedAt),
        or(eq(projects.ownerId, watches.userId), eq(projects.visibility, 'shared')),
      ))
    const rows = this.db.select().from(watches).where(or(
      and(eq(watches.state, 'active'), lte(watches.nextCheckAt, now)), and(eq(watches.state, 'paused'), notExists(live)),
    )).orderBy(watches.nextCheckAt).all()
    // Serialize work on a credential (including rate limits and two PRs in one session),
    // without holding up every other account when a forge request times out.
    const accounts = new Map<string, Watch[]>()
    for (const row of rows) {
      // Only the newer version that saved the session can wake it: what happens meanwhile stays for it to see.
      const session = this.conversation(row.conversationId)
      if (session && !tryParseAgentConfig(session.config)) continue
      if (!accounts.has(row.userId)) accounts.set(row.userId, [])
      accounts.get(row.userId)!.push(row)
    }
    await mapLimited([...accounts.values()], 4, (account) => this.pollAccount(account, signal, now))
  }

  private async pollAccount(rows: Watch[], signal: AbortSignal, now: number) {
    const reads = new Map<string, PullRead>()
    const userId = rows[0]!.userId
    let changed = false
    for (const row of rows) {
      if (signal.aborted) return
      if (row.state === 'active' && (this.limitedUntil.get(row.userId) ?? 0) > now) continue
      changed = true
      try {
        await this.poll(row, signal, now, reads)
      } catch (err) {
        if (signal.aborted) return
        this.logger.warn({ watch: row.id, err }, 'pull request check failed')
        const progress = progressOf(row)
        const error = err instanceof GitHubError ? err : null
        const delay = error?.retryAfterMs
        if (delay) this.limitedUntil.set(row.userId, now + delay)
        if (error && !error.transient) {
          await this.pause(row, progress, error.code === 'board_github_incomplete' ? 'github' : 'access', now)
        } else if (!delay && ++progress.errors >= 8) {
          await this.pause(row, progress, 'github', now)
        } else {
          saveWatch(this.db, row, { issue: 'github', nextCheckAt: now + (delay ?? Math.min(POLL * 2 ** (progress.errors - 1), 900_000)) }, progress)
        }
      }
    }
    if (!signal.aborted && changed) this.changed(userId)
    if ((this.limitedUntil.get(userId) ?? 0) <= now) this.limitedUntil.delete(userId)
  }

  private async poll(row: Watch, signal: AbortSignal, now: number, reads: Map<string, PullRead>) {
    const progress = progressOf(row)
    const project = findReadableProject(this.db, row.projectId, row.userId, { archived: 'exclude' })
    const session = this.conversation(row.conversationId)
    if (!project || !session || session.archivedAt !== null || session.projectId !== row.projectId || session.userId !== row.userId) {
      saveWatch(this.db, row, { state: 'stopped', issue: !session || session.archivedAt !== null ? 'archived' : 'moved' }, progress,
        { at: now, action: 'stopped' })
      return
    }
    if (row.state === 'paused') return
    if (!watchEnabled(this.db, row.userId)) return this.pause(row, progress, 'disabled', now)
    // A receipt means the message queue took responsibility before a crash. Recover that
    // exact snapshot so a new failed run on the same SHA can still wake the session.
    const delivery = progress.delivery
    if (delivery) {
      delete progress.delivery
      const sent = this.db.select({ id: messageDeliveries.clientMessageId }).from(messageDeliveries).where(and(
        eq(messageDeliveries.conversationId, row.conversationId), eq(messageDeliveries.clientMessageId, delivery.id),
      )).get()
      if (sent) {
        const { events, snapshot, notify, ignored } = delivery
        progress.snapshot = snapshot
        delete progress.waiting
        if (corrective(events)) progress.attempts++
        const at = now
        const state = events.includes('merged') ? 'merged' : events.includes('closed') ? 'closed' : 'active'
        const items: PullRequestHistoryItem[] = [{ at, action: 'woke', events, head: snapshot.head }]
        if (notify.length) items.push({ at, action: 'notified', events: notify, head: snapshot.head })
        if (ignored.length) items.push({ at, action: 'ignored', events: ignored, head: snapshot.head })
        if (state !== 'active') items.push({ at, action: state, head: snapshot.head })
        const saved = saveWatch(this.db, row, { state, checkedAt: at }, progress, ...items)
        if (!saved) return
        row = saved
        if (notify.length) await this.notify(row, notify, null)
        if (state !== 'active' || !this.current(row, signal)) return
      }
    }
    const connection = this.client(row, signal)
    if (!connection) return this.pause(row, progress, 'access', now)
    const { client } = connection
    if (await originRepo(project.workspacePath) !== row.repo) return this.pause(row, progress, 'workspace', now)
    if (signal.aborted) return
    const key = `${connection.key}:${pullUrl(row)}`
    const read = reads.get(key) ?? await client.read(row.number)
    reads.set(key, read)
    if (signal.aborted) return
    const { pull } = read
    const open = pull.state === 'OPEN'
    const previous = progress.snapshot
    const markers = findSessionMarkers(pull.body)
    if (progress.started !== undefined && !previous &&
      (!open || !read.isAuthor || (progress.marker && !markers.includes(row.conversationId)) ||
        markers.some((id) => id !== row.conversationId) || !(Date.parse(pull.createdAt) >= progress.started - 5000) ||
        Date.parse(pull.createdAt) > row.createdAt + 5000)) {
      saveWatch(this.db, row, { state: 'stopped', issue: 'ambiguous' }, progress, { at: now, action: 'stopped', issue: 'ambiguous' })
      return
    }
    // A manual URL may already have expired when it was pasted. Never spend a turn
    // reporting a closure that predates the watch.
    if (!open && !previous) {
      const state = pull.state === 'MERGED' ? 'merged' : 'closed'
      saveWatch(this.db, row, { state, checkedAt: now }, progress, { at: now, action: state })
      return
    }
    if (open && (pull.headRepository?.nameWithOwner.toLowerCase() !== row.repo || pull.headRefName === pull.baseRefName ||
      (previous && (previous.branch !== pull.headRefName || previous.base !== pull.baseRefName)))) {
      return this.pause(row, progress, 'workspace', now)
    }
    const tree = open ? await pullWorkspace(this.db, project, session, row.repo, pull.headRefName) : null
    if (open && (!tree || (progress.path && progress.path !== tree.path))) return this.pause(row, progress, 'workspace', now)
    if (tree) progress.path = tree.path
    const { changes, snapshot, fresh } = observePull(read, progress, progress.started ?? row.createdAt)
    const settings = watchSettings(this.db, row.projectId)
    const wake = changes.filter((event) => settings.reactions[event] === 'wake')
    const notify = changes.filter((event) => settings.reactions[event] === 'notify')
    const ignored = changes.filter((event) => settings.reactions[event] === 'ignore')
    const items: PullRequestHistoryItem[] = []
    const entry = (action: PullRequestHistoryItem['action'], events?: PullRequestEvent[]) =>
      items.push({ at: now, action, events, head: snapshot.head })
    const patch = {
      checkedAt: now, nextCheckAt: now + POLL,
      issue: open && settings.autonomy === 'merge' && pull.stack ? 'stack' as const : null,
    }
    progress.errors = 0

    const leftQueue = changes.includes('dequeued')
    if (progress.mergeHead && progress.mergeHead !== snapshot.head) {
      delete progress.mergeHead
      delete progress.mergeId
      delete progress.submittedAt
    }
    if (snapshot.queued) {
      if (!previous?.queued) entry('queued')
      delete progress.mergeId
      progress.mergeHead = snapshot.head
    } else if (previous?.queued && open) {
      // Removing a PR from the queue must not immediately enqueue the same head again.
      progress.dequeuedHead = previous.head
      delete progress.mergeHead
      delete progress.mergeId
      delete progress.submittedAt
    }
    const mergeReady = canMerge(read, settings) && !leftQueue && !progress.mergeHead && progress.dequeuedHead !== snapshot.head
    const needsIdle = wake.length > 0 || mergeReady
    const clean = tree && needsIdle ? tree.head === snapshot.head && await cleanWorkspace(tree.path) : true

    // Re-read after the network and git calls. A pause, move, archive, policy edit or a
    // newly occupied runner must win over the pass which started with the old settings.
    if (!this.current(row, signal) || !connection.valid() || JSON.stringify(settings) !== JSON.stringify(watchSettings(this.db, row.projectId))) return
    const latest = this.conversation(row.conversationId)!
    if (latest.worktreeId !== session.worktreeId) return this.pause(row, progress, 'workspace', now)
    const waitingForQuota = needsIdle && this.db.select({ id: usageLimitResumes.id }).from(usageLimitResumes).where(and(
      eq(usageLimitResumes.conversationId, row.conversationId), eq(usageLimitResumes.status, 'scheduled'),
      isNull(usageLimitResumes.resolvedAt),
    )).limit(1).get()
    const busy = needsIdle && (latest.status === 'running' || latest.status === 'awaiting_input' ||
      waitingForQuota || !this.sessions.canWake(row.conversationId))
    const exhausted = corrective(wake) && progress.attempts >= ATTEMPTS
    if (ignored.length) entry('ignored', ignored)
    if (notify.length) entry('notified', notify)
    if (snapshot.checks === 'failure') progress.awaitingGreen = true
    if (snapshot.checks === 'success') delete progress.awaitingGreen
    const recovered = snapshot.checks === 'success' || (snapshot.checks === 'none' && !progress.awaitingGreen)
    if (recovered && !snapshot.conflict && !read.changesRequested) progress.attempts = 0
    // Consume independent notifications now, including when a delivery fails. Only
    // requested interventions can be retried after resuming this watch.
    const defer = async (issue?: PullRequestWatchIssue) => {
      if (!issue && (previous?.head !== snapshot.head || progress.waiting?.events.join() !== wake.join())) entry('waiting', wake)
      progress.waiting = { events: wake, remarks: fresh.filter((r) => wake.includes(r.event)).map((r) => r.key) }
      progress.snapshot = snapshot
      const saved = saveWatch(this.db, row, patch, progress, ...items)
      if (!saved) return
      if (issue) return this.pause(saved, progress, issue, now, notify)
      if (notify.length) await this.notify(saved, notify, null)
    }
    if (busy) return defer()
    if (!clean || exhausted) return defer(exhausted ? 'attempts' : 'workspace')
    if (wake.length) {
      const id = randomUUID()
      progress.delivery = { id, events: wake, snapshot, notify, ignored }
      const reserved = saveWatch(this.db, row, {}, progress)
      if (!reserved) return
      row = reserved
      try {
        await this.sessions.sendMessage(row.conversationId, id, wakeMessage(pullUrl(row), snapshot, progress.path ?? project.workspacePath, wake, settings, fresh))
      } catch {
        delete progress.delivery
        return defer('delivery')
      }
      delete progress.delivery
      if (corrective(wake)) progress.attempts++
      entry('woke', wake)
    }

    delete progress.waiting
    progress.snapshot = snapshot
    if (!open) {
      delete progress.mergeId
      delete progress.mergeHead
      entry(pull.state === 'MERGED' ? 'merged' : 'closed')
    } else if (progress.mergeId || (mergeReady && !wake.length)) {
      if (!this.current(row, signal)) return
      // An accepted PUT may outlive this process. Persist its SHA before sending, so recovery
      // observes the outcome and never issues a blind second merge request.
      if (!progress.mergeId) {
        progress.mergeHead = snapshot.head
        progress.submittedAt = now
        entry('merging')
      }
      const reserved = saveWatch(this.db, row, patch, progress, ...items)
      if (!reserved) return
      return this.requestMerge(client, reserved, progress, snapshot.head, now, notify, signal)
    }
    if (signal.aborted) return
    const state = open ? 'active' : pull.state === 'MERGED' ? 'merged' : 'closed'
    const saved = saveWatch(this.db, row, { ...patch, state }, progress, ...items)
    if (!saved) return
    if (open && !snapshot.queued && progress.mergeHead && progress.submittedAt && now - progress.submittedAt > 10 * 60_000) {
      return this.pause(saved, progress, 'mergeFailed', now, notify)
    }
    if (notify.length) await this.notify(saved, notify, null)
  }

  private current(row: Watch, signal: AbortSignal) {
    if (signal.aborted) return false
    const latest = this.db.select({ revision: watches.revision }).from(watches).where(eq(watches.id, row.id)).get()
    const session = this.conversation(row.conversationId)
    return latest?.revision === row.revision && session?.archivedAt === null && session.projectId === row.projectId &&
      session.userId === row.userId && watchEnabled(this.db, row.userId) &&
      !!findReadableProject(this.db, row.projectId, row.userId, { archived: 'exclude' })
  }

  private async requestMerge(client: PullClient, row: Watch, progress: Progress, head: string, now: number, notify: PullRequestEvent[], signal: AbortSignal) {
    const items: PullRequestHistoryItem[] = []
    const failed = () => this.pause(row, progress, 'mergeFailed', now, notify)
    let retryAt: number | undefined
    try {
      const result = progress.mergeId
        ? await client.mergeResult(row.number, progress.mergeId)
        : await client.merge(row.number, head)
      if (signal.aborted) return
      if (result.status === 'failed' || result.details?.bypass_rules ||
        (result.details?.expected_head_sha && result.details.expected_head_sha !== head)) {
        return failed()
      }
      progress.mergeHead = head
      if (result.status === 'pending') {
        if (!result.details?.uuid || result.details.expected_head_sha !== head ||
          (progress.mergeId && result.details.uuid !== progress.mergeId) ||
          (progress.submittedAt && now - progress.submittedAt > 10 * 60_000)) {
          return failed()
        }
        progress.mergeId = result.details.uuid
      } else {
        delete progress.mergeId
        if (result.status === 'enqueued' && progress.snapshot) {
          progress.snapshot.queued = true
          items.push({ at: now, action: 'queued', head })
        }
      }
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof GitHubError && error.retryAfterMs) this.limitedUntil.set(row.userId, now + error.retryAfterMs)
      // Reading a known merge UUID is safe to retry. A timed-out PUT can already be in
      // GitHub's queue and needs a human to check before another submission.
      if (progress.mergeId && error instanceof GitHubError && error.transient && progress.submittedAt &&
        now - progress.submittedAt <= 10 * 60_000) {
        retryAt = now + (error.retryAfterMs ?? POLL)
      } else return failed()
    }
    // Only a subsequent read of the PR announces a merge, including after queue admission.
    const saved = saveWatch(this.db, row, retryAt ? { issue: 'github', nextCheckAt: retryAt } : {}, progress, ...items)
    if (saved && notify.length) await this.notify(saved, notify, null)
  }

  private async pause(row: Watch, progress: Progress, issue: PullRequestWatchIssue, at: number, events: PullRequestEvent[] = []) {
    if (issue === 'mergeFailed') {
      delete progress.submittedAt
      delete progress.mergeId
      delete progress.mergeHead
    }
    if (saveWatch(this.db, row, { state: 'paused', issue }, progress, { at, action: 'paused', issue }) && issue !== 'disabled') {
      await this.notify(row, events, issue)
    }
  }

  private async notify(row: Watch, events: PullRequestEvent[], issue: PullRequestWatchIssue | null) {
    const { userId, repo, number, projectId, conversationId } = row
    const url = conversationPath({ projectId, id: conversationId })
    await this.notifications.dispatch(userId, {
      kind: 'pullRequest', projectId, source: { type: 'conversation', id: conversationId },
      toast: { kind: 'pullRequest', repo, number, projectId, conversationId, events, issue },
      push: {
        kind: 'pullRequest', url, pullEvents: events, pullPaused: issue !== null, title: 'Pull request', body: `${repo}#${number}`,
        tag: [`pr-watch-${row.id}`, issue, ...events].filter(Boolean).join('-'),
      },
    }).catch((err) => this.logger.warn({ err, watch: row.id }, 'pull request notification failed'))
  }
}

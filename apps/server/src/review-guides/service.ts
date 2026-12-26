import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm'
import { conversations, projects, reviewGuides, worktrees, type ConversationRow, type ReviewGuideRow } from '@sillage/db'
import {
  conversationPath, type CheckpointFile, type CreateReviewGuideBody, type ReviewGuideDetailDto, type ReviewGuideDto, type ReviewTarget,
  createReviewGuideBodySchema,
} from '@sillage/protocol'
import type { AgentRegistry } from '../agents/registry.js'
import { CheckpointError } from '../checkpoints.js'
import type { AppContext } from '../context.js'
import { createConversation } from '../conversations/create.js'
import { readableConversation } from '../conversations/access.js'
import { conversationWorking, restingRunVerdict } from '../conversations/run-verdict.js'
import { updateConversation } from '../conversations/update.js'
import { detach } from '../detach.js'
import { Refusal, badRequest, conflict, forbidden, notFound } from '../errors.js'
import type { AppEvents } from '../events/app-events.js'
import type { EventLog } from '../events/event-log.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import type { Notifications } from '../notifications/dispatcher.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { readUserSettings } from '../settings/user-settings.js'
import { resolveConversationCwd } from '../workspace.js'
import { listWorktrees } from '../worktrees/assess.js'
import { branchChange, changeMoved, pinChange, reviewDirectory, readChangePatch, turnChange, unpinChange, type ReviewChange } from './change.js'
import { acceptGuide, fileList, numberedPatch, patchLines, reviewPrompt } from './guide.js'
import { readerConfig } from '../welcome/policy.js'
import { reviewConfig } from './policy.js'

/** Characters of diff per `read_review_change` answer: past it the agent asks for the next part. */
const READ_CHARS = 30_000
const REQUEST_CHARS = 2_000
const MAX_REQUESTS = 8

interface Deps {
  sessions: Pick<SessionManager, 'sendMessage' | 'dropCheckpoints' | 'reloadConfig'>
  events: AppEvents
  registry: AgentRegistry
  log: EventLog
  notifications?: Pick<Notifications, 'dispatch'>
  logger?: Logger
}

const sameTarget = (a: ReviewTarget, b: ReviewTarget) =>
  a.scope === 'turn' ? b.scope === 'turn' && a.turnKey === b.turnKey : b.scope === 'branch' && a.path === b.path

/**
 * Guided reviews: freezes a change, starts a read-only session to order it into steps, and keeps
 * what it publishes. Only ever started by the person, since each guide spends quota.
 */
export class ReviewGuideService {
  private unsubscribe?: () => void
  private readonly logger: Logger

  constructor(private readonly ctx: AppContext, private readonly deps: Deps) {
    this.logger = deps.logger ?? subsystemLogger('review-guides')
  }

  start(): void {
    this.unsubscribe ??= this.deps.events.on('status', ({ conversationId }) => this.settle(conversationId))
    // Readers the previous process left mid-turn were marked interrupted before this starts.
    for (const { writerId } of this.ctx.db.select({ writerId: reviewGuides.writerId }).from(reviewGuides).where(eq(reviewGuides.state, 'writing')).all()) {
      this.settle(writerId)
    }
  }

  stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = undefined
  }

  list(conversationId: string, userId: string): ReviewGuideDto[] {
    this.readable(conversationId, userId)
    return this.dtos(this.ctx.db.select().from(reviewGuides).where(eq(reviewGuides.conversationId, conversationId)).orderBy(desc(reviewGuides.createdAt)).all())
  }

  async detail(id: string, userId: string): Promise<ReviewGuideDetailDto> {
    const { guide, conversation } = this.load(id, userId)
    const stale = guide.target.scope === 'branch' && guide.state === 'ready' && (await changeMoved(this.directory(guide, conversation), guide.afterTree))
    return { ...this.dtos([guide])[0]!, stale }
  }

  async fileDiff(id: string, userId: string, path: string): Promise<{ patch: string; truncated: boolean }> {
    const { guide, conversation } = this.load(id, userId)
    const file = guide.files.find((entry) => entry.path === path)
    if (!file) throw notFound('review_file_missing', 'This file is not part of the reviewed change.')
    return this.git(() => this.patch(guide, conversation, file))
  }

  async create(conversationId: string, userId: string, input: CreateReviewGuideBody): Promise<ReviewGuideDto> {
    const { target, config: requested, title } = createReviewGuideBodySchema.parse(input)
    const conversation = this.writable(conversationId, userId)
    const config = readerConfig(requested)
    if (!conversation.projectId) throw badRequest('review_project_only', 'Guided reviews need a project conversation.')
    if (!this.ctx.config.mcp.sillageServer) throw badRequest('review_needs_tools', 'Guided reviews need Sillage\'s agent tools, turned off on this server.')
    this.assertIdle(conversationId, target)

    const change = await this.git(() => this.change(conversation, target))
    if (change.files.length === 0) throw badRequest('review_empty', 'There is nothing to review here.')
    const cwd = target.scope === 'branch' ? target.path : resolveConversationCwd(this.ctx.db, conversation)
    const resolved = await this.deps.registry.adapter(config.agent).resolveDefaults(reviewConfig(config))
    // Reading the change took a moment: another tab may have asked for the same guide.
    this.assertIdle(conversationId, target)

    const guide: ReviewGuideRow = {
      id: randomUUID(), conversationId, writerId: randomUUID(), target, branch: change.branch, base: change.base,
      agent: resolved.agent, model: resolved.model, state: 'writing', error: null, beforeTree: change.before, afterTree: change.after,
      files: change.files, steps: [], read: [], createdAt: Date.now(),
    }
    // Before the session: it learns from this row that it only reads, and which tools it has.
    this.ctx.db.insert(reviewGuides).values(guide).run()
    try {
      await this.git(() => pinChange(cwd, conversationId, guide.id, change))
      await createConversation({ db: this.ctx.db, sessions: this.deps.sessions, events: this.deps.events }, {
        id: guide.writerId,
        projectId: conversation.projectId,
        userId,
        agent: resolved.agent,
        config: resolved,
        worktreeId: target.scope === 'branch' ? this.worktreeAt(conversation.projectId, target.path) : conversation.worktreeId,
        cardId: null,
        topicId: conversation.topicId,
        title,
        origin: null,
        firstMessage: {
          clientMessageId: randomUUID(),
          text: reviewPrompt({ files: change.files, requests: this.requests(conversationId, target), language: this.language(userId), directory: cwd }),
          attachments: [], mentions: [], skills: [],
        },
      })
    } catch (err) {
      this.ctx.db.delete(reviewGuides).where(eq(reviewGuides.id, guide.id)).run()
      detach(unpinChange(cwd, conversationId, guide.id), 'review refs cleanup')
      throw err
    }
    this.changed()
    return this.dtos([guide])[0]!
  }

  markRead(id: string, userId: string, read: number[]): void {
    const { guide } = this.load(id, userId, 'write')
    const steps = [...new Set(read)].filter((index) => index < guide.steps.length).sort((a, b) => a - b)
    this.ctx.db.update(reviewGuides).set({ read: steps }).where(eq(reviewGuides.id, id)).run()
    this.changed()
  }

  /** The reading session's tools. Nothing else reaches them: the guide is found by its writer. */
  async tool(writerId: string, kind: string, payload: Record<string, unknown>): Promise<string> {
    const guide = this.ctx.db.select().from(reviewGuides).where(eq(reviewGuides.writerId, writerId)).get()
    const conversation = guide && this.ctx.db.select().from(conversations).where(eq(conversations.id, guide.conversationId)).get()
    if (!guide || !conversation) throw new Refusal('This tool belongs to a guided review started from Sillage.')
    if (kind === 'read_review_change') return this.readChange(guide, conversation, payload)

    const steps = await acceptGuide(payload, guide.files, async (file) => patchLines((await this.patch(guide, conversation, file)).patch))
    this.ctx.db.update(reviewGuides).set({ steps, state: 'ready', error: null, read: [] }).where(eq(reviewGuides.id, guide.id)).run()
    this.replaceOlder(guide, conversation)
    this.changed()
    if (guide.state !== 'ready') this.announce(conversation)
    const forgotten = steps.at(-1)?.rest ? steps.at(-1)!.files.length : 0
    return `Guide published${forgotten ? `. ${forgotten} changed file(s) belonged to no step: Sillage listed them at the end` : ''}. End your turn now.`
  }

  private async readChange(guide: ReviewGuideRow, conversation: ConversationRow, payload: Record<string, unknown>): Promise<string> {
    if (payload.path === undefined || payload.path === null || payload.path === '') return `Changed files:\n${fileList(guide.files)}`
    const file = guide.files.find((entry) => entry.path === payload.path)
    if (!file) throw new Refusal(`\`${String(payload.path)}\` is not a changed file. Call without \`path\` for the list.`)
    const { patch, truncated } = await this.patch(guide, conversation, file)
    const text = numberedPatch(patch)
    const from = typeof payload.offset === 'number' && payload.offset > 0 ? Math.floor(payload.offset) : 0
    const part = text.slice(from, from + READ_CHARS)
    const next = from + part.length
    return [
      `${file.path} (${file.kind}). Numbers are those of the new file; on \`-\` lines, of the old one.`,
      part || '(no text to show)',
      next < text.length ? `[Continues: call again with offset ${next}.]` : truncated ? '[The rest of this file is too large to show.]' : null,
    ].filter(Boolean).join('\n')
  }

  /** A guide whose reader came to rest without publishing has failed; one that published is put away. */
  private settle(writerId: string): void {
    try {
      const guide = this.ctx.db.select().from(reviewGuides).where(eq(reviewGuides.writerId, writerId)).get()
      if (!guide) return
      const writer = this.ctx.db.select().from(conversations).where(eq(conversations.id, writerId)).get()
      if (!writer) {
        if (guide.state === 'writing') this.fail(guide, null)
        return
      }
      if (conversationWorking({ status: writer.status, background: writer.backgroundCount, loops: writer.loopCount })) return
      const verdict = restingRunVerdict(this.deps.log, writerId, writer.status)
      if (verdict.status === 'pending') return
      if (guide.state === 'writing') return this.fail(guide, verdict.status === 'failed' ? verdict.error : null)
      // Its work is in the guide now. Once only: a person who reopens it to ask a question keeps it.
      if (guide.state === 'ready' && writer.archivedAt === null && writer.turnCount <= 1) {
        detach(updateConversation(this.ctx, { sessions: this.deps.sessions, events: this.deps.events }, writer, { archived: true }), 'review session archive')
      }
    } catch (err) {
      this.logger.error({ err, writerId }, 'guided review not settled')
    }
  }

  private fail(guide: ReviewGuideRow, error: string | null): void {
    this.ctx.db.update(reviewGuides).set({ state: 'failed', error }).where(and(eq(reviewGuides.id, guide.id), eq(reviewGuides.state, 'writing'))).run()
    this.changed()
  }

  /** One guide per target: the previous one stays until its successor is there. */
  private replaceOlder(guide: ReviewGuideRow, conversation: ConversationRow): void {
    const older = this.ctx.db.select().from(reviewGuides)
      .where(and(eq(reviewGuides.conversationId, guide.conversationId), ne(reviewGuides.id, guide.id), ne(reviewGuides.state, 'writing'))).all()
      .filter((row) => sameTarget(row.target, guide.target))
    if (older.length === 0) return
    this.ctx.db.delete(reviewGuides).where(inArray(reviewGuides.id, older.map((row) => row.id))).run()
    for (const row of older) detach(unpinChange(this.directory(row, conversation), row.conversationId, row.id), 'review refs cleanup')
  }

  private announce(conversation: ConversationRow): void {
    if (!this.deps.notifications) return
    const french = readUserSettings(this.ctx.db, conversation.userId).interfaceLanguage !== 'en'
    detach(this.deps.notifications.dispatch(conversation.userId, {
      kind: 'turnCompleted',
      conversationId: conversation.id,
      source: null,
      projectId: conversation.projectId,
      push: {
        title: french ? 'Ta revue guidée est prête' : 'Your guided review is ready',
        body: conversation.title,
        url: conversationPath({ projectId: conversation.projectId, id: conversation.id }),
        tag: `review-${conversation.id}`,
      },
    }), 'guided review notification')
  }

  private language(userId: string): string {
    const language = readUserSettings(this.ctx.db, userId).interfaceLanguage
    return language === 'en' ? 'English' : language === 'fr' ? 'French' : 'the language of the person\'s requests'
  }

  private assertIdle(conversationId: string, target: ReviewTarget): void {
    const writing = this.ctx.db.select().from(reviewGuides)
      .where(and(eq(reviewGuides.conversationId, conversationId), eq(reviewGuides.state, 'writing'))).all()
    if (writing.some((row) => sameTarget(row.target, target))) throw conflict('review_running', 'A guided review of this change is already being written.')
  }

  private async change(conversation: ConversationRow, target: ReviewTarget): Promise<ReviewChange> {
    if (target.scope === 'turn') {
      const completed = this.deps.log.latest(conversation.id, ['checkpoint.completed'], 1000)
        .find(({ event }) => event.type === 'checkpoint.completed' && event.key === target.turnKey)?.event
      if (completed?.type !== 'checkpoint.completed' || completed.status !== 'ready') throw notFound('checkpoint_missing', 'The changes of this turn are not available.')
      return turnChange(resolveConversationCwd(this.ctx.db, conversation), conversation.id, target.turnKey, completed.truncated ? null : completed.files)
    }
    // Any path would otherwise let an account read a repository Sillage never showed it.
    const project = this.ctx.db.select({ path: projects.workspacePath }).from(projects).where(eq(projects.id, conversation.projectId!)).get()
    const trees = project ? await listWorktrees(project.path) : []
    if (!trees.some((tree) => tree.path === target.path)) throw notFound('worktree_not_found', 'This worktree is not part of the project.')
    return branchChange(target.path)
  }

  /** What the person asked for, so that the reader can tell an unrequested change. */
  private requests(conversationId: string, target: ReviewTarget): string[] {
    const opener = target.scope === 'turn'
      ? this.deps.log.latest(conversationId, ['checkpoint.started'], 1000).map(({ event }) => event)
          .find((event) => event.type === 'checkpoint.started' && event.key === target.turnKey)
      : undefined
    const messageId = opener?.type === 'checkpoint.started' ? opener.messageId : undefined
    const texts = this.deps.log.latest(conversationId, ['message.completed'], 1000).flatMap(({ event }) => {
      if (event.type !== 'message.completed' || event.role !== 'user' || event.parentToolCallId) return []
      const text = event.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n').trim()
      return text ? [{ id: event.messageId, text: text.length > REQUEST_CHARS ? `${text.slice(0, REQUEST_CHARS)}…` : text }] : []
    })
    const at = messageId ? texts.findIndex(({ id }) => id === messageId) : -1
    // Newest first: for a turn, its own message and the few before that explain it.
    return (at === -1 ? texts.slice(0, MAX_REQUESTS) : texts.slice(at, at + 3)).reverse().map(({ text }) => text)
  }

  private worktreeAt(projectId: string, path: string): string | null {
    return this.ctx.db.select({ id: worktrees.id }).from(worktrees)
      .where(and(eq(worktrees.projectId, projectId), eq(worktrees.path, path), isNull(worktrees.removedAt))).get()?.id ?? null
  }

  private directory(guide: ReviewGuideRow, conversation: ConversationRow): string {
    return reviewDirectory(this.ctx.db, conversation, guide.target.scope === 'branch' ? guide.target.path : undefined)
  }

  private patch(guide: ReviewGuideRow, conversation: ConversationRow, file: CheckpointFile) {
    return readChangePatch(this.directory(guide, conversation), { before: guide.beforeTree, after: guide.afterTree }, file)
  }

  private async git<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (err) {
      if (err instanceof CheckpointError) throw badRequest(err.code, err.detail)
      throw err
    }
  }

  private readable(conversationId: string, userId: string): ConversationRow {
    const conversation = readableConversation(this.ctx.db, conversationId, userId)
    if (!conversation) throw notFound('conversation_not_found', 'Conversation not found.')
    return this.ctx.db.select().from(conversations).where(eq(conversations.id, conversationId)).get()!
  }

  /** A guide spends its owner's quota and its remarks go to their session: like a message, owner only. */
  private writable(conversationId: string, userId: string): ConversationRow {
    const conversation = this.readable(conversationId, userId)
    if (conversation.userId !== userId) throw forbidden('conversation_write_forbidden', 'Only the conversation owner can write to it.')
    return conversation
  }

  private load(id: string, userId: string, access: 'read' | 'write' = 'read'): { guide: ReviewGuideRow; conversation: ConversationRow } {
    const guide = this.ctx.db.select().from(reviewGuides).where(eq(reviewGuides.id, id)).get()
    if (!guide) throw notFound('review_not_found', 'Guided review not found.')
    return { guide, conversation: access === 'write' ? this.writable(guide.conversationId, userId) : this.readable(guide.conversationId, userId) }
  }

  private dtos(rows: ReviewGuideRow[]): ReviewGuideDto[] {
    const writers = new Set(rows.length === 0 ? [] : this.ctx.db.select({ id: conversations.id }).from(conversations)
      .where(inArray(conversations.id, rows.map((row) => row.writerId))).all().map(({ id }) => id))
    return rows.map(({ id, conversationId, writerId, target, branch, base, agent, model, state, error, files, steps, read, createdAt }) => ({
      id, conversationId, writerId: writers.has(writerId) ? writerId : null, target, branch, base, agent, model, state, error, files, steps, read, createdAt,
    }))
  }

  private changed(): void {
    this.deps.events.listsChanged({ reach: 'shared', kinds: ['reviewGuides'] })
  }
}

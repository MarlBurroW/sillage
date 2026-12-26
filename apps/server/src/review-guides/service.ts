import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, isNull, lt, ne } from 'drizzle-orm'
import { conversations, projects, reviewGuides, worktrees, type ConversationRow, type ReviewGuideRow } from '@sillage/db'
import {
  conversationPath, createPullReviewGuideBodySchema, createReviewGuideBodySchema, type AgentConfig, type CheckpointFile, type ConversationReviewTarget,
  type CreatePullReviewGuideBody, type CreateReviewGuideBody, type PullRequestRef, type PullReviewTarget, type ReviewGuideDetailDto,
  type ReviewGuideDto, type ReviewTarget,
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
import { credentialEnv } from '../git-credential/helper.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import type { Notifications } from '../notifications/dispatcher.js'
import { findReadableProject } from '../projects/access.js'
import type { PullRequestInbox } from '../pull-requests/inbox.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { readUserSettings } from '../settings/user-settings.js'
import { resolveConversationCwd } from '../workspace.js'
import { listWorktrees } from '../worktrees/assess.js'
import {
  PULL_REFS, branchChange, changeMoved, pinChange, pullChange, readChangePatch, readChangedTree, repositoryRoot, reviewDirectory, turnChange,
  unpinChange, type ReviewChange,
} from './change.js'
import { acceptGuide, fileList, numberedPatch, numberedText, patchLines, reviewPrompt } from './guide.js'
import { readerConfig } from '../welcome/policy.js'
import { reviewConfig } from './policy.js'

/** Characters of diff per `read_review_change` answer: past it the agent asks for the next part. */
const READ_CHARS = 30_000
const REQUEST_CHARS = 2_000
const MAX_REQUESTS = 8
/** A pull request is read around the days it is open: its guide does not hold its commits in the clone forever. */
const PULL_GUIDE_MS = 90 * 86_400_000

interface Deps {
  sessions: Pick<SessionManager, 'sendMessage' | 'dropCheckpoints' | 'reloadConfig'>
  events: AppEvents
  registry: AgentRegistry
  log: EventLog
  notifications?: Pick<Notifications, 'dispatch'>
  /** Reads the pull requests to review, with the account's own token. */
  pulls?: Pick<PullRequestInbox, 'detail'>
  logger?: Logger
}

function targetKey(target: ReviewTarget): string {
  if (target.scope === 'turn') return `turn:${target.turnKey}`
  return target.scope === 'branch' ? `branch:${target.path}` : `pull:${target.owner}/${target.name}#${target.number}`.toLowerCase()
}
const sameTarget = (a: ReviewTarget, b: ReviewTarget) => targetKey(a) === targetKey(b)

/** Whose guides these are: a conversation's, or for a pull request an account's. */
type Subject = Pick<ReviewGuideRow, 'conversationId' | 'userId'>
const ofSubject = ({ conversationId, userId }: Subject) => (conversationId ? eq(reviewGuides.conversationId, conversationId) : eq(reviewGuides.userId, userId!))
const refScope = (guide: Pick<ReviewGuideRow, 'conversationId'>) => guide.conversationId ?? PULL_REFS

/** One answer's worth of a long text, and how to ask for what follows. */
function part(payload: Record<string, unknown>, text: string, heading: string, ending: string | null = null): string {
  const from = typeof payload.offset === 'number' && payload.offset > 0 ? Math.floor(payload.offset) : 0
  const shown = text.slice(from, from + READ_CHARS)
  const next = from + shown.length
  return [heading, shown || '(no text to show)', next < text.length ? `[Continues: call again with offset ${next}.]` : ending].filter(Boolean).join('\n')
}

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

  /** The account's guides of one pull request. They are its own: a review is written in one's own name. */
  listPull(userId: string, ref: PullRequestRef): ReviewGuideDto[] {
    const target: PullReviewTarget = { scope: 'pull', ...ref }
    return this.dtos(this.ctx.db.select().from(reviewGuides).where(eq(reviewGuides.userId, userId)).orderBy(desc(reviewGuides.createdAt)).all()
      .filter((guide) => sameTarget(guide.target, target) && this.ownPull(guide, userId)))
  }

  async detail(id: string, userId: string): Promise<ReviewGuideDetailDto> {
    const guide = this.load(id, userId)
    const stale = guide.target.scope === 'branch' && guide.state === 'ready' && (await changeMoved(await this.directory(guide), guide.afterTree))
    return { ...this.dtos([guide])[0]!, stale }
  }

  async fileDiff(id: string, userId: string, path: string): Promise<{ patch: string; truncated: boolean }> {
    const guide = this.load(id, userId)
    const file = guide.files.find((entry) => entry.path === path)
    if (!file) throw notFound('review_file_missing', 'This file is not part of the reviewed change.')
    return this.git(() => this.patch(guide, file))
  }

  async create(conversationId: string, userId: string, input: CreateReviewGuideBody): Promise<ReviewGuideDto> {
    const { target, config, title } = createReviewGuideBodySchema.parse(input)
    const conversation = this.writable(conversationId, userId)
    if (!conversation.projectId) throw badRequest('review_project_only', 'Guided reviews need a project conversation.')
    const subject = { conversationId, userId: null }
    this.assertReady(config, subject, target)
    const cwd = target.scope === 'branch' ? target.path : resolveConversationCwd(this.ctx.db, conversation)
    return this.launch({
      id: randomUUID(), subject, userId, projectId: conversation.projectId, target, config, title, cwd, directory: cwd,
      change: await this.git(() => this.change(conversation, target)),
      worktreeId: target.scope === 'branch' ? this.worktreeAt(conversation.projectId, target.path) : conversation.worktreeId,
      topicId: conversation.topicId,
      prompt: { requests: this.requests(conversationId, target) },
    })
  }

  /**
   * Someone's pull request. Its commits are fetched into the clone of the project working in that
   * repository, where nothing checks them out: a change from a stranger is read, never run.
   */
  async createPull(userId: string, ref: PullRequestRef, input: CreatePullReviewGuideBody): Promise<ReviewGuideDto> {
    const { config, title } = createPullReviewGuideBodySchema.parse(input)
    const target: PullReviewTarget = { scope: 'pull', owner: ref.owner, name: ref.name, number: ref.number }
    const subject = { conversationId: null, userId }
    this.assertReady(config, subject, target)
    const pull = await this.deps.pulls!.detail(userId, ref)
    const project = pull.projectId ? findReadableProject(this.ctx.db, pull.projectId, userId, { archived: 'exclude' }) : null
    if (!project) throw badRequest('review_pull_project', 'Add this repository as a project first: the reader needs its code.')
    this.forgetOldPulls(userId)
    const id = randomUUID()
    const directory = await this.git(() => repositoryRoot(project.workspacePath))
    const change = await this.git(() => pullChange(directory, {
      url: `https://github.com/${pull.repo}.git`, number: pull.number, base: pull.base, branch: pull.branch,
    }, id, credentialEnv(this.ctx.config.paths, userId)))
    return this.launch({
      id, subject, userId, projectId: project.id, target, config, title, cwd: project.workspacePath, directory, change,
      worktreeId: null, topicId: null, prompt: { requests: [], pull },
    })
  }

  /** Everything that can be refused before the change is read, which takes a moment. */
  private assertReady(config: AgentConfig, subject: Subject, target: ReviewTarget): void {
    readerConfig(config)
    if (!this.ctx.config.mcp.sillageServer) throw badRequest('review_needs_tools', 'Guided reviews need Sillage\'s agent tools, turned off on this server.')
    this.assertIdle(subject, target)
  }

  private async launch({ id, subject, userId, projectId, target, config, title, cwd, directory, change, worktreeId, topicId, prompt }: {
    id: string
    subject: Subject
    userId: string
    projectId: string
    target: ReviewTarget
    config: AgentConfig
    title: string
    /** Where the reader works, and where the change's paths start. */
    cwd: string
    directory: string
    change: ReviewChange & { head?: string }
    worktreeId: string | null
    topicId: string | null
    prompt: Pick<Parameters<typeof reviewPrompt>[0], 'requests' | 'pull'>
  }): Promise<ReviewGuideDto> {
    if (change.files.length === 0) throw badRequest('review_empty', 'There is nothing to review here.')
    const reader = readerConfig(config)
    const resolved = await this.deps.registry.adapter(reader.agent).resolveDefaults(reviewConfig(reader))
    // Reading the change took a moment: another tab may have asked for the same guide.
    this.assertIdle(subject, target)

    const guide: ReviewGuideRow = {
      id, ...subject, projectId: subject.conversationId ? null : projectId, writerId: randomUUID(), target,
      branch: change.branch, base: change.base, head: change.head ?? null,
      agent: resolved.agent, model: resolved.model, state: 'writing', error: null, beforeTree: change.before, afterTree: change.after,
      files: change.files, steps: [], read: [], createdAt: Date.now(),
    }
    // Before the session: it learns from this row that it only reads, and which tools it has.
    this.ctx.db.insert(reviewGuides).values(guide).run()
    try {
      await this.git(() => pinChange(directory, refScope(guide), guide.id, change))
      await createConversation({ db: this.ctx.db, sessions: this.deps.sessions, events: this.deps.events }, {
        id: guide.writerId,
        projectId,
        userId,
        agent: resolved.agent,
        config: resolved,
        worktreeId,
        cardId: null,
        topicId,
        title,
        origin: null,
        firstMessage: {
          clientMessageId: randomUUID(),
          text: reviewPrompt({ files: change.files, language: this.language(userId), directory: cwd, ...prompt }),
          attachments: [], mentions: [], skills: [],
        },
      })
    } catch (err) {
      this.ctx.db.delete(reviewGuides).where(eq(reviewGuides.id, guide.id)).run()
      detach(unpinChange(directory, refScope(guide), guide.id), 'review refs cleanup')
      throw err
    }
    this.changed()
    return this.dtos([guide])[0]!
  }

  markRead(id: string, userId: string, read: number[]): void {
    const guide = this.load(id, userId, 'write')
    const steps = [...new Set(read)].filter((index) => index < guide.steps.length).sort((a, b) => a - b)
    this.ctx.db.update(reviewGuides).set({ read: steps }).where(eq(reviewGuides.id, id)).run()
    this.changed()
  }

  /** The reading session's tools. Nothing else reaches them: the guide is found by its writer. */
  async tool(writerId: string, kind: string, payload: Record<string, unknown>): Promise<string> {
    const guide = this.ctx.db.select().from(reviewGuides).where(eq(reviewGuides.writerId, writerId)).get()
    if (!guide) throw new Refusal('This tool belongs to a guided review started from Sillage.')
    if (kind === 'read_review_change') return this.readChange(guide, payload)

    const steps = await acceptGuide(payload, guide.files, async (file) => patchLines((await this.patch(guide, file)).patch))
    this.ctx.db.update(reviewGuides).set({ steps, state: 'ready', error: null, read: [] }).where(eq(reviewGuides.id, guide.id)).run()
    this.replaceOlder(guide)
    this.changed()
    if (guide.state !== 'ready') this.announce(guide)
    const forgotten = steps.at(-1)?.rest ? steps.at(-1)!.files.length : 0
    return `Guide published${forgotten ? `. ${forgotten} changed file(s) belonged to no step: Sillage listed them at the end` : ''}. End your turn now.`
  }

  private async readChange(guide: ReviewGuideRow, payload: Record<string, unknown>): Promise<string> {
    if (payload.path === undefined || payload.path === null || payload.path === '') return `Changed files:\n${fileList(guide.files)}`
    if (payload.whole === true) return this.readWhole(guide, payload)
    const file = guide.files.find((entry) => entry.path === payload.path)
    if (!file) throw new Refusal(`\`${String(payload.path)}\` is not a changed file. Call without \`path\` for the list, or with \`whole: true\` to read a file the change does not touch.`)
    const { patch, truncated } = await this.patch(guide, file)
    return part(payload, numberedPatch(patch), `${file.path} (${file.kind}). Numbers are those of the new file; on \`-\` lines, of the old one.`,
      truncated ? '[The rest of this file is too large to show.]' : null)
  }

  /** The code around the change, at the reviewed version: the disk may hold another one. */
  private async readWhole(guide: ReviewGuideRow, payload: Record<string, unknown>): Promise<string> {
    const path = String(payload.path)
    const directory = await this.directory(guide)
    const text = await this.git(() => readChangedTree(directory, guide.afterTree, path))
    if (text === null) throw new Refusal(`The reviewed version has no text file \`${path}\`. Paths start at \`${directory}\`.`)
    return part(payload, numberedText(text), `${path}, whole, as the change leaves it. Excerpts may only quote lines its diff shows.`)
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
  private replaceOlder(guide: ReviewGuideRow): void {
    const older = this.ctx.db.select().from(reviewGuides)
      .where(and(ofSubject(guide), ne(reviewGuides.id, guide.id), ne(reviewGuides.state, 'writing'))).all()
      .filter((row) => sameTarget(row.target, guide.target))
    this.drop(older)
  }

  private drop(guides: ReviewGuideRow[]): void {
    if (guides.length === 0) return
    this.ctx.db.delete(reviewGuides).where(inArray(reviewGuides.id, guides.map((row) => row.id))).run()
    for (const row of guides) detach(this.directory(row).then((cwd) => unpinChange(cwd, refScope(row), row.id)), 'review refs cleanup')
  }

  private forgetOldPulls(userId: string): void {
    this.drop(this.ctx.db.select().from(reviewGuides)
      .where(and(eq(reviewGuides.userId, userId), ne(reviewGuides.state, 'writing'), lt(reviewGuides.createdAt, Date.now() - PULL_GUIDE_MS))).all())
  }

  /** On what the guide is about: the conversation, or the pull request's page. */
  private announce(guide: ReviewGuideRow): void {
    const conversation = this.conversationOf(guide)
    const userId = guide.userId ?? conversation?.userId
    if (!this.deps.notifications || !userId) return
    const { target } = guide
    const french = readUserSettings(this.ctx.db, userId).interfaceLanguage !== 'en'
    detach(this.deps.notifications.dispatch(userId, {
      kind: 'turnCompleted',
      ...(conversation ? { conversationId: conversation.id } : {}),
      source: null,
      projectId: conversation?.projectId ?? guide.projectId,
      push: {
        title: french ? 'Ta revue guidée est prête' : 'Your guided review is ready',
        body: conversation?.title ?? (target.scope === 'pull' ? `${target.owner}/${target.name}#${target.number}` : ''),
        url: target.scope === 'pull' ? `/pulls/${target.owner}/${target.name}/${target.number}` : conversationPath({ projectId: conversation?.projectId ?? null, id: guide.conversationId! }),
        tag: `review-${conversation?.id ?? guide.id}`,
      },
    }), 'guided review notification')
  }

  private conversationOf(guide: Pick<ReviewGuideRow, 'conversationId'>): ConversationRow | undefined {
    return guide.conversationId ? this.ctx.db.select().from(conversations).where(eq(conversations.id, guide.conversationId)).get() : undefined
  }

  private language(userId: string): string {
    const language = readUserSettings(this.ctx.db, userId).interfaceLanguage
    return language === 'en' ? 'English' : language === 'fr' ? 'French' : 'the language of the person\'s requests'
  }

  private assertIdle(subject: Subject, target: ReviewTarget): void {
    const writing = this.ctx.db.select().from(reviewGuides)
      .where(and(ofSubject(subject), eq(reviewGuides.state, 'writing'))).all()
    if (writing.some((row) => sameTarget(row.target, target))) throw conflict('review_running', 'A guided review of this change is already being written.')
  }

  private async change(conversation: ConversationRow, target: ConversationReviewTarget): Promise<ReviewChange> {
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
  private requests(conversationId: string, target: ConversationReviewTarget): string[] {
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

  /** Where the guide's trees are read from, and its paths start. */
  private async directory(guide: ReviewGuideRow): Promise<string> {
    const conversation = this.conversationOf(guide)
    if (conversation) return reviewDirectory(this.ctx.db, conversation, guide.target.scope === 'branch' ? guide.target.path : undefined)
    const project = guide.projectId ? this.ctx.db.select({ path: projects.workspacePath }).from(projects).where(eq(projects.id, guide.projectId)).get() : undefined
    return project ? repositoryRoot(project.path) : ''
  }

  private async patch(guide: ReviewGuideRow, file: CheckpointFile) {
    return readChangePatch(await this.directory(guide), { before: guide.beforeTree, after: guide.afterTree }, file)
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

  private load(id: string, userId: string, access: 'read' | 'write' = 'read'): ReviewGuideRow {
    const guide = this.ctx.db.select().from(reviewGuides).where(eq(reviewGuides.id, id)).get()
    if (!guide || (!guide.conversationId && !this.ownPull(guide, userId))) throw notFound('review_not_found', 'Guided review not found.')
    if (guide.conversationId) this[access === 'write' ? 'writable' : 'readable'](guide.conversationId, userId)
    return guide
  }

  /** The guide quotes the project's code: losing the project takes it away too. */
  private ownPull(guide: ReviewGuideRow, userId: string): boolean {
    return guide.userId === userId && guide.projectId !== null && Boolean(findReadableProject(this.ctx.db, guide.projectId, userId, { archived: 'include' }))
  }

  private dtos(rows: ReviewGuideRow[]): ReviewGuideDto[] {
    const writers = new Set(rows.length === 0 ? [] : this.ctx.db.select({ id: conversations.id }).from(conversations)
      .where(inArray(conversations.id, rows.map((row) => row.writerId))).all().map(({ id }) => id))
    return rows.map(({ id, conversationId, writerId, target, branch, base, head, agent, model, state, error, files, steps, read, createdAt }) => ({
      id, conversationId, writerId: writers.has(writerId) ? writerId : null, target, branch, base, head, agent, model, state, error, files, steps, read, createdAt,
    }))
  }

  private changed(): void {
    this.deps.events.listsChanged({ reach: 'shared', kinds: ['reviewGuides'] })
  }
}

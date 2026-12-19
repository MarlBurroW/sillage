import { continueInProject } from '../../conversations/continue-in-project.js'
import { deliverMessage } from '../../conversations/send.js'
import { join } from 'node:path'
import { readableConversation, readableConversationFilter } from '../../conversations/access.js'
import { createHash, randomUUID } from 'node:crypto'
import { and, asc, desc, eq, isNotNull, isNull, min, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import {
  cards,
  conversationFavorites,
  conversationHandoffs,
  conversationProjectMoves,
  conversationReads,
  conversations,
  projects,
  users,
  writeTransaction,
  type ConversationRow,
} from '@sillage/db'
import {
  createConversationBodySchema,
  editDiffQuerySchema,
  eventBodyRefSchema,
  elicitationAnswerBodySchema,
  forkConversationBodySchema,
  handoffConversationBodySchema,
  markReadBodySchema,
  moveConversationBodySchema,
  permissionDecisionBodySchema,
  planDecisionBodySchema,
  questionAnswerBodySchema,
  parseAgentConfig,
  AGENT_CAPABILITIES,
  reorderConversationsBodySchema,
  resumeQueuedBodySchema,
  sendMessageBodySchema,
  sideQuestionBodySchema,
  type SideQuestionAnswerDto,
  steerBodySchema,
  updateConversationBodySchema,
  type CardLinkDto,
  type ConversationDto,
  type ConversationMetrics,
  type ConversationStatus,
  type EditDiffDto,
  type HandoffDto,
  type JournalPageDto,
  type ToolOutputDto,
} from '@sillage/protocol'
import { ForkError, type AgentRegistry } from '../../agents/registry.js'
import { hasMessageReceipt } from '../../sessions/message-queue.js'
import type { OutgoingAttachment } from '../../agents/types.js'
import { isInlineImage, type AttachmentStore } from '../../attachments/store.js'
import { createConversation } from '../../conversations/create.js'
import { deleteConversation } from '../../conversations/delete.js'
import { readUserSettings } from '../../settings/user-settings.js'
import {
  buildHandoff,
  clampHandoffTokens,
  HandoffError,
  readHandoffItems,
} from '../../conversations/handoff.js'
import { conversationMetrics, type UsageSummary } from '../../conversations/metrics.js'
import { statusSnapshot } from '../../sessions/session-journal.js'
import type { PriceCatalog } from '../../pricing/catalog.js'
import { conversationsUsage } from '../../pricing/conversation-usage.js'
import type { WebhookService } from '../../webhooks/service.js'
import { assertWorktreeBelongs } from '../v1/access.js'
import { advanceCardOnLaunch, assertCardInProject, readCardLink } from '../../board/cards.js'
import { coalesceDeltas } from '../../events/coalesce.js'
import { readWorkflowAgentThread } from '../../agents/claude/workflow-threads.js'
import { resolveConversationCwd } from '../../workspace.js'
import type { EventLog } from '../../events/event-log.js'
import type { SessionManager } from '../../sessions/session-manager.js'
import type { AppContext } from '../context.js'
import { badRequest, conflict, forbidden, notFound } from '../errors.js'
import { requireUser } from '../require-user.js'
import { detach } from '../../detach.js'

/** Replay page limits (`EventLog.readForReplay`). Every page costs a round trip and clients load sequentially; 500-event pages required 147 requests for the largest conversation. Byte limits bound database payloads and daemon memory; row limits bound the preceding listing. Keep the cap at 16 MB: the largest conversations replay below 96 MB in a constrained heap, whereas old 500-event pages exceeded 128 MB. Larger pages save a few round trips at the expense of memory also needed by active sessions. */
const PAGE_ROWS = 5000
const PAGE_BYTES = 16_000_000

/** A draft's first send has no server-side conversation ID yet. Scope its UUID to this account and original location. */
function draftConversationId(userId: string, projectId: string | null, clientMessageId: string): string {
  const digest = createHash('sha256').update(JSON.stringify([userId, projectId, clientMessageId])).digest()
  // RFC 9562 UUIDv8 allows application-defined bits and retains normal session links.
  digest[6] = (digest[6]! & 0x0f) | 0x80
  digest[8] = (digest[8]! & 0x3f) | 0x80
  const hex = digest.subarray(0, 16).toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

/**
 * Pass `lastReadSeq`, `card` and `favorite` instead of rereading: list routes fetch them in one
 * join, while reading each row would make sidebar work quadratic. Lists also pass the owner's name
 * and the priced usage they read for every row at once.
 */
export function conversationToDto(
  row: ConversationRow,
  userId: string,
  lastReadSeq: number,
  card: CardLinkDto | null,
  favorite: boolean,
  listed: { ownerName: string | null; usage: UsageSummary | null } = { ownerName: null, usage: null },
): ConversationDto {
  return {
    id: row.id,
    projectId: row.projectId,
    worktreeId: row.worktreeId,
    card,
    topicId: row.topicId,
    userId: row.userId,
    title: row.title,
    titleSetByUser: row.titleSetByUser,
    ownerName: listed.ownerName,
    agent: row.agent,
    forkedFromId: row.forkedFromId,
    handoffFromId: row.handoffFromId,
    config: parseAgentConfig(row.config),
    status: row.status,
    lastSeq: row.lastSeq,
    lastNotableSeq: row.lastNotableSeq,
    lastReadSeq,
    costUsd: row.costUsd,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    metrics: conversationMetrics(row, listed.usage),
    pinned: row.pinned,
    favorite,
    position: row.position,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    isOwner: row.userId === userId,
    origin: row.originLabel
      ? { tokenId: row.createdByTokenId, label: row.originLabel }
      : null,
    scheduleId: row.scheduleId,
    benchmarkId: row.benchmarkId,
    welcome: row.welcome,
  }
}

export function registerConversationRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  log: EventLog,
  sessions: SessionManager,
  registry: AgentRegistry,
  attachments: AttachmentStore,
  webhooks: WebhookService,
  /** Prices list rows' usage; absent in tests, where rows carry none. */
  prices: PriceCatalog | null = null,
): void {
  /** Resolves outgoing attachments in client-selected order. Unknown IDs, other users' files and already-sent files reject the whole request: silently omitting files would be worse, since users would assume the agent received everything. */
  const resolveAttachments = (userId: string, ids: string[]): OutgoingAttachment[] => {
    if (ids.length === 0) return []

    const byId = new Map(attachments.listClaimable(userId, ids).map((row) => [row.id, row]))
    return ids.map((id) => {
      const row = byId.get(id)
      if (!row) {
        throw badRequest(
          'attachment_unavailable',
          'Attachment {id} is unavailable or has already been sent.',
          { id },
        )
      }
      return {
        id: row.id,
        filename: row.filename,
        mimeType: row.mimeType,
        sizeBytes: row.sizeBytes,
        path: row.storagePath,
        inlineImage: isInlineImage(row.mimeType),
      }
    })
  }
  /** Account read cursor, zero before the thread was ever opened. */
  const readCursor = (conversationId: string, userId: string): number => {
    const row = ctx.db
      .select({ lastReadSeq: conversationReads.lastReadSeq })
      .from(conversationReads)
      .where(
        and(
          eq(conversationReads.conversationId, conversationId),
          eq(conversationReads.userId, userId),
        ),
      )
      .get()
    return row?.lastReadSeq ?? 0
  }

  /** Whether this conversation is a favorite for this account. Individual reads only. */
  const isFavorite = (conversationId: string, userId: string): boolean =>
    ctx.db
      .select({ conversationId: conversationFavorites.conversationId })
      .from(conversationFavorites)
      .where(
        and(
          eq(conversationFavorites.conversationId, conversationId),
          eq(conversationFavorites.userId, userId),
        ),
      )
      .get() !== undefined

  /** Read: project owner or shared project. Write: conversation owner. */
  const loadReadable = async (conversationId: string, userId: string) => readableConversation(ctx.db, conversationId, userId)

  const loadWritable = async (conversationId: string, userId: string) => {
    const conversation = await loadReadable(conversationId, userId)
    if (conversation.userId !== userId) {
      throw forbidden('conversation_write_forbidden', 'Only the conversation owner can write to it.')
    }
    return conversation
  }

  /** List rows as DTOs, with their usage priced in one read for all of them. */
  const listedDtos = (
    rows: { conversation: ConversationRow; ownerName: string | null; lastReadSeq: number | null; favoritedAt: number | null; card: CardLinkDto | null }[],
    userId: string,
  ): ConversationDto[] => {
    const usage = prices ? conversationsUsage(ctx.db, prices, rows.map((row) => row.conversation.id)) : new Map<string, UsageSummary>()
    return rows.map((row) =>
      conversationToDto(row.conversation, userId, row.lastReadSeq ?? 0, row.card, row.favoritedAt !== null, {
        ownerName: row.ownerName,
        usage: usage.get(row.conversation.id) ?? null,
      }),
    )
  }

  /** All visible conversations across projects. The sidebar groups them by project; one request replaces one per project. */
  app.get('/api/conversations', async (request) => {
    const user = requireUser(request)

    const rows = ctx.db
      .select({
        conversation: conversations,
        ownerName: users.displayName,
        lastReadSeq: conversationReads.lastReadSeq,
        favoritedAt: conversationFavorites.createdAt,
        card: {
          id: cards.id,
          number: cards.number,
          title: cards.title,
          column: cards.column,
        },
      })
      .from(conversations)
      .leftJoin(users, eq(users.id, conversations.userId))
      .leftJoin(cards, eq(cards.id, conversations.cardId))
      .leftJoin(projects, eq(projects.id, conversations.projectId))
      .leftJoin(
        conversationReads,
        and(
          eq(conversationReads.conversationId, conversations.id),
          eq(conversationReads.userId, user.id),
        ),
      )
      .leftJoin(
        conversationFavorites,
        and(
          eq(conversationFavorites.conversationId, conversations.id),
          eq(conversationFavorites.userId, user.id),
        ),
      )
      // Include archived conversations: the sidebar places them in its collapsed section.
      // Separate queries would add a round trip on every expansion and require reloading
      // both lists to see unarchiving.
      .where(readableConversationFilter(user.id))
      .orderBy(desc(conversations.pinned), asc(conversations.position))
      .all()

    return listedDtos(rows, user.id)
  })

  app.get('/api/projects/:id/conversations', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const includeArchived = (request.query as { archived?: string }).archived === '1'

    const project = ctx.db.select().from(projects).where(eq(projects.id, id)).get()
    if (!project) throw notFound('project_not_found', 'Project not found.')
    if (project.ownerId !== user.id && project.visibility !== 'shared') {
      throw notFound('project_not_found', 'Project not found.')
    }

    const rows = ctx.db
      .select({
        conversation: conversations,
        ownerName: users.displayName,
        lastReadSeq: conversationReads.lastReadSeq,
        favoritedAt: conversationFavorites.createdAt,
        card: {
          id: cards.id,
          number: cards.number,
          title: cards.title,
          column: cards.column,
        },
      })
      .from(conversations)
      .leftJoin(users, eq(users.id, conversations.userId))
      .leftJoin(cards, eq(cards.id, conversations.cardId))
      .leftJoin(
        conversationReads,
        and(
          eq(conversationReads.conversationId, conversations.id),
          eq(conversationReads.userId, user.id),
        ),
      )
      .leftJoin(
        conversationFavorites,
        and(
          eq(conversationFavorites.conversationId, conversations.id),
          eq(conversationFavorites.userId, user.id),
        ),
      )
      .where(
        includeArchived
          ? eq(conversations.projectId, id)
          : and(eq(conversations.projectId, id), isNull(conversations.archivedAt)),
      )
      .orderBy(desc(conversations.pinned), asc(conversations.position))
      .all()

    return listedDtos(rows, user.id)
  })

  const creatingDrafts = new Map<string, Promise<ConversationRow>>()
  for (const endpoint of ['/api/projects/:id/conversations', '/api/discussions']) app.post(endpoint, async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = createConversationBodySchema.parse(request.body)

    if (body.config.agent !== body.agent) {
      throw badRequest('config_agent_mismatch', 'The configuration does not match the selected CLI.')
    }
    if (id) {
      const project = ctx.db.select().from(projects).where(eq(projects.id, id)).get()
      if (!project || (project.ownerId !== user.id && project.visibility !== 'shared')) throw notFound('project_not_found', 'Project not found.')
    } else if (body.worktreeId || body.cardId) {
      throw badRequest('personal_project_target', 'Personal discussions cannot use a project worktree or card.')
    }

    const first = body.firstMessage
    const draftId = first && draftConversationId(user.id, id ?? null, first.clientMessageId)
    const create = async () => {
      if (first && draftId) {
        const existing = ctx.db.select().from(conversations).where(eq(conversations.id, draftId)).get()
        if (existing) {
          if (existing.userId !== user.id || existing.projectId !== (id ?? null)) {
            throw conflict('draft_conversation_moved', 'This draft no longer belongs to this project.')
          }
          // Check before resolving uploads: acceptance already claimed them. A crash between
          // inserting the conversation and accepting its first message leaves no receipt.
          if (!hasMessageReceipt(ctx.db, existing.id, first.clientMessageId, first, 'send')) {
            await sessions.sendMessage(existing.id, first.clientMessageId, first.text,
              resolveAttachments(user.id, first.attachmentIds), first.mentions, first.skills, first.voice)
          }
          return existing
        }
      }

      sessions.assertCliEnabled(body.agent)
      if (body.worktreeId) assertWorktreeBelongs(ctx, id, body.worktreeId)
      if (body.cardId) assertCardInProject(ctx, body.cardId, id)
      const config = await registry.adapter(body.agent).resolveDefaults(body.config)
      const row = await createConversation(ctx.db, sessions, {
        id: draftId,
        projectId: id ?? null,
        workspaceRoot: join(ctx.config.paths.data, 'discussions'),
        userId: user.id,
        agent: body.agent,
        config,
        worktreeId: body.worktreeId,
        cardId: body.cardId,
        topicId: body.topicId,
        title: body.title,
        origin: null,
        firstMessage: first && {
          clientMessageId: first.clientMessageId,
          text: first.text,
          attachments: resolveAttachments(user.id, first.attachmentIds),
          mentions: first.mentions,
          skills: first.skills,
          voice: first.voice,
        },
      })
      if (body.cardId) advanceCardOnLaunch(ctx, body.cardId)
      return row
    }

    // Serialise concurrent retries only for this draft. Each retry checks its own payload
    // against the committed receipt, including when a previous request lost its response.
    const previous = draftId && creatingDrafts.get(draftId)
    const pending = previous ? previous.then(create, create) : create()
    if (draftId) creatingDrafts.set(draftId, pending)
    const row = await pending.finally(() => {
      if (draftId && creatingDrafts.get(draftId) === pending) creatingDrafts.delete(draftId)
    })

    // Start the cursor at zero: clients mark conversations read when opening them,
    // as usual. Advancing it early would misrepresent database state.
    return reply
      .status(201)
      .send(conversationToDto(row, user.id, 0, readCardLink(ctx, row.cardId), false))
  })

  /** Manual conversation order within a project. Clients send the complete intended list; rewriting positions together avoids gaps and ties caused by individual moves. */
  for (const endpoint of ['/api/projects/:id/conversations/order', '/api/discussions/order']) app.post(endpoint, async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = reorderConversationsBodySchema.parse(request.body)

    if (id) {
      const project = ctx.db.select().from(projects).where(eq(projects.id, id)).get()
      if (!project || (project.ownerId !== user.id && project.visibility !== 'shared')) throw notFound('project_not_found', 'Project not found.')
    }

    const known = new Set(
      ctx.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(id ? eq(conversations.projectId, id) : and(isNull(conversations.projectId), eq(conversations.userId, user.id)))
        .all()
        .map((row) => row.id),
    )
    // An ID outside the project would move another project's conversation:
    // reject the whole request rather than apply a partial order.
    const intruder = body.ids.find((conversationId) => !known.has(conversationId))
    if (intruder) {
      throw badRequest(
        'conversation_not_in_project',
        'Conversation {id} does not belong to this project.',
        { id: intruder },
      )
    }

    writeTransaction(ctx.db, (tx) => {
      body.ids.forEach((conversationId, index) => {
        tx.update(conversations)
          .set({ position: index })
          .where(eq(conversations.id, conversationId))
          .run()
      })
    })

    return { ok: true }
  })

  /** Forks a conversation at a point in its history. Source read access suffices: forking shared conversations is a read, and forks belong to their creator. Order matters: fork the native session first, the only step susceptible to external failures, so failure leaves nothing in the database. */
  app.post('/api/conversations/:id/project', async (request, reply) => {
    const user = requireUser(request)
    const source = await loadWritable((request.params as { id: string }).id, user.id)
    const result = await continueInProject(ctx, sessions, source, user.id, request.body)
    return reply.status(201).send(conversationToDto(result.conversation, user.id, 0, null, false))
  })

  app.post('/api/conversations/:id/fork', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = forkConversationBodySchema.parse(request.body)
    const source = await loadReadable(id, user.id)

    if (body.throughSeq > source.lastSeq) {
      throw badRequest('fork_point_unknown', 'This cut point is beyond the end of the thread.')
    }

    let portable: ReturnType<typeof buildHandoff> | null = null
    let agentSessionId: string | null
    const handoff = ctx.db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, id)).get()
    const moves = ctx.db.select().from(conversationProjectMoves).where(and(eq(conversationProjectMoves.conversationId, id), isNotNull(conversationProjectMoves.throughSeq))).all()
    try {
      // A moved session has several native histories. Its normalized journal alone covers every cut point.
      portable = !AGENT_CAPABILITIES[source.agent].nativeFork || moves.length > 0
        ? buildHandoff(readHandoffItems(log, id, body.throughSeq), { id, title: source.title, agent: source.agent }, source.agent, clampHandoffTokens(undefined), handoff?.fromConversationId === id ? undefined : handoff)
        : null
      agentSessionId = portable ? null : await sessions.forkSession(id, body.throughSeq)
    } catch (err) {
      if (err instanceof ForkError) throw badRequest('fork_failed', err.message)
      if (err instanceof HandoffError) throw badRequest(err.code, err.message)
      throw err
    }

    const [lowest] = ctx.db
      .select({ min: min(conversations.position) })
      .from(conversations)
      .where(source.projectId ? eq(conversations.projectId, source.projectId) : and(isNull(conversations.projectId), eq(conversations.userId, user.id)))
      .all()

    const now = Date.now()
    const row: ConversationRow = {
      ...source,
      id: randomUUID(),
      userId: user.id,
      ...(source.agent === 'antigravity' && source.userId !== user.id ? { config: JSON.stringify(readUserSettings(ctx.db, user.id).agentDefaults.antigravity) } : {}),
      title: body.title ?? `${source.title} (branche)`,
      titleSetByUser: body.title !== undefined,
      titleSetByAgent: false,
      agentSessionId,
      forkedFromId: source.id,
      // People open forks through the interface: inheriting source origin markers
      // would incorrectly attribute them to an unrelated token.
      createdByTokenId: null,
      originLabel: null,
      scheduleId: null,
      benchmarkId: null,
      welcome: false,
      status: 'idle',
      // The journal is copied immediately afterward and sets the real counter.
      lastSeq: 0,
      pinned: false,
      position: (lowest?.min ?? 0) - 1,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    }
    // One transaction: a fork row without its journal shows an empty thread while the agent
    // remembers the whole history (invariant I2), and nothing would ever fill it in.
    const copied = writeTransaction(ctx.db, (tx) => {
      tx.insert(conversations).values(row).run()

      for (const move of moves) tx.insert(conversationProjectMoves).values({
        ...move, id: randomUUID(), conversationId: row.id, throughSeq: Math.min(move.throughSeq!, body.throughSeq),
      }).run()

      const count = log.copyThrough(id, row.id, body.throughSeq, tx)

      // Forks of continuations remain continuations: context arrives through the system
      // prompt on every start and would be lost without a dedicated row.
      if (portable) {
        tx.insert(conversationHandoffs).values({ conversationId: row.id, fromConversationId: id, throughSeq: body.throughSeq, budgetTokens: portable.budgetTokens, text: portable.text, createdAt: now }).run()
      } else if (handoff) {
        tx.insert(conversationHandoffs).values({ ...handoff, conversationId: row.id }).run()
      }
      return count
    })
    // Copied turn markers must reference the same snapshots.
    await sessions.inheritCheckpoints(id, row.id)
    // After the commit: `append` opens its own transaction and broadcasts once it commits.
    if (portable) {
      log.append(row.id, { type: 'agent.notice', code: moves.length ? 'project_move_fork' : 'portable_fork', level: 'info', message: 'This fork receives the retained conversation as portable context.', details: { throughSeq: body.throughSeq, budgetTokens: portable.budgetTokens } })
    }

    // Forks inherit card attachment: they explore the same work differently.
    return reply
      .status(201)
      .send(
        conversationToDto(
          { ...row, lastSeq: copied + (portable ? 1 : 0) },
          user.id,
          0,
          readCardLink(ctx, row.cardId),
          false,
        ),
      )
  })

  /** Continues a conversation in another CLI. Read permission matches forks: continuing shared conversations is a read, and the new conversation belongs to its creator. Nothing is sent to the CLI here: save the selection with the conversation; the first new request starts a session with this context in its system prompt. */
  app.post('/api/conversations/:id/handoff', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = handoffConversationBodySchema.parse(request.body)
    const source = await loadReadable(id, user.id)

    if (body.config.agent !== body.agent) {
      throw badRequest('config_agent_mismatch', 'The configuration does not match the selected CLI.')
    }
    // Before `resolveDefaults`, which may launch the CLI to list its models.
    sessions.assertCliEnabled(body.agent)

    const budgetTokens = clampHandoffTokens(body.budgetTokens)
    let handoff
    try {
      handoff = buildHandoff(
        readHandoffItems(log, id),
        { id: source.id, title: source.title, agent: source.agent },
        body.agent,
        budgetTokens,
        ctx.db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, id)).get(),
      )
    } catch (err) {
      if (err instanceof HandoffError) throw badRequest(err.code, err.message)
      throw err
    }

    const config = await registry.adapter(body.agent).resolveDefaults(body.config)
    const row = await createConversation(ctx.db, sessions, {
      projectId: source.projectId,
      workspaceId: source.workspaceId,
      userId: user.id,
      agent: body.agent,
      config,
      // Same tree and work: the same task continued with another
      // tool.
      worktreeId: source.worktreeId,
      cardId: source.cardId,
      topicId: source.topicId,
      title: body.title ?? source.title,
      origin: null,
      handoff: {
        fromConversationId: source.id,
        throughSeq: source.lastSeq,
        budgetTokens,
        text: handoff.text,
      },
    })

    return reply
      .status(201)
      .send(conversationToDto(row, user.id, 0, readCardLink(ctx, row.cardId), false))
  })

  app.post('/api/conversations/:id/move', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await loadWritable(id, user.id)
    const body = moveConversationBodySchema.parse(request.body)
    return sessions.moveToProject(id, user.id, body.project)
  })

  /** Context received from the source, allowing users to see what the agent knows. */
  app.get('/api/conversations/:id/handoff', async (request): Promise<HandoffDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await loadReadable(id, user.id)
    const row = ctx.db
      .select()
      .from(conversationHandoffs)
      .where(eq(conversationHandoffs.conversationId, id))
      .get()
    if (!row) throw notFound('handoff_not_found', 'This conversation does not continue another one.')
    return {
      fromConversationId: row.fromConversationId,
      throughSeq: row.throughSeq,
      budgetTokens: row.budgetTokens,
      bytes: Buffer.byteLength(row.text),
      text: row.text,
      createdAt: row.createdAt,
    }
  })

  app.get('/api/conversations/:id', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const conversation = await loadReadable(id, user.id)
    return conversationToDto(
      conversation,
      user.id,
      readCursor(id, user.id),
      readCardLink(ctx, conversation.cardId),
      isFavorite(id, user.id),
    )
  })

  /** Advances the read cursor. Any reader may do so, including without write access: tracking what one has read does not modify the conversation. */
  app.post('/api/conversations/:id/read', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = markReadBodySchema.parse(request.body)
    const conversation = await loadReadable(id, user.id)

    // Bound to this conversation's journal: clients following several conversations
    // will eventually send the previous one's `seq`; a cursor beyond existing entries
    // would prematurely mark all future output as read.
    const seq = Math.min(body.seq, conversation.lastSeq)
    const now = Date.now()
    ctx.db
      .insert(conversationReads)
      .values({ conversationId: id, userId: user.id, lastReadSeq: seq, updatedAt: now })
      .onConflictDoUpdate({
        target: [conversationReads.conversationId, conversationReads.userId],
        // Let the database calculate `max` rather than preread it: concurrent tabs cannot
        // move each other's cursor backward,
        // regardless of arrival order.
        set: {
          lastReadSeq: sql`max(excluded.last_read_seq, ${conversationReads.lastReadSeq})`,
          updatedAt: now,
        },
      })
      .run()

    return { lastReadSeq: readCursor(id, user.id) }
  })

  /** Adds or removes the caller's bookmark. Any reader may do so for the same reason as read cursors: bookmarking does not modify conversations. Both operations are idempotent, so clients need not know the previous state. */
  app.put('/api/conversations/:id/favorite', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await loadReadable(id, user.id)

    ctx.db
      .insert(conversationFavorites)
      .values({ conversationId: id, userId: user.id, createdAt: Date.now() })
      .onConflictDoNothing()
      .run()

    return { favorite: true }
  })

  app.delete('/api/conversations/:id/favorite', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await loadReadable(id, user.id)

    ctx.db
      .delete(conversationFavorites)
      .where(
        and(
          eq(conversationFavorites.conversationId, id),
          eq(conversationFavorites.userId, user.id),
        ),
      )
      .run()

    return { favorite: false }
  })

  app.get('/api/conversations/:id/thread', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await loadReadable(id, user.id)
    const query = request.query as { before?: string; after?: string }
    const before = query.before === undefined ? undefined : Number(query.before)
    const after = query.after === undefined ? undefined : Number(query.after)
    if ([before, after].some((value) => value !== undefined && (!Number.isSafeInteger(value) || value < 0))) {
      throw badRequest('invalid_thread_cursor', 'Invalid thread cursor.')
    }
    reply.header('cache-control', 'no-store')
    return log.thread.page(id, before, after)
  })

  app.get('/api/conversations/:id/events', async (request): Promise<JournalPageDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const asked = Number((request.query as { after?: string }).after ?? 0)
    const after = Number.isFinite(asked) ? asked : 0
    const conversation = await loadReadable(id, user.id)

    const bodies = (request.query as { bodies?: string }).bodies === '1'
    const page = log.readForReplay(id, after, { rows: PAGE_ROWS, bytes: PAGE_BYTES, bodies })
    return {
      entries: coalesceDeltas(page.entries).map((entry) => ({
        seq: entry.seq,
        ts: entry.ts,
        event: entry.event,
      })),
      nextAfter: page.nextAfter,
      lastSeq: conversation.lastSeq,
    }
  })

  // Body routes follow conversation visibility, including readers of shared projects.
  // No native/raw payload is exposed and no caller-supplied JSON path is evaluated.
  app.get('/api/conversations/:id/events/:seq/body/:field', async (request, reply) => {
    const user = requireUser(request)
    const { id, seq, field } = request.params as { id: string; seq: string; field: string }
    await loadReadable(id, user.id)
    const block = (request.query as { block?: string }).block
    const ref = eventBodyRefSchema.parse({ seq: Number(seq), field, ...(block === undefined ? {} : { block: Number(block) }) })
    const found = log.eventBody(id, ref.seq, ref.field, ref.block)
    if (!found) throw notFound('event_body_not_found', 'Content not found in this conversation.')
    return reply.header('cache-control', 'private, no-store').send(found)
  })

  app.get('/api/conversations/:id/events/:seq/images/:block', async (request, reply) => {
    const user = requireUser(request)
    const { id, seq, block } = request.params as { id: string; seq: string; block: string }
    await loadReadable(id, user.id)
    const ref = eventBodyRefSchema.parse({ seq: Number(seq), field: 'output', block: Number(block) })
    const url = log.eventImage(id, ref.seq, ref.block!)
    // Raster images only: active content (HTML/SVG) must never execute on our origin.
    const match = url && /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,/.exec(url)
    if (!match) throw notFound('event_body_not_found', 'Content not found in this conversation.')
    return reply.type(match[1]!).header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, no-store')
      .send(Buffer.from(url!.slice(match[0].length), 'base64'))
  })

  /** Full tool-call output. History replay returns previews of large outputs to avoid transferring megabytes nobody opens. Tool cards request full bodies here only when expanded. */
  app.get('/api/conversations/:id/tools/:toolCallId/output', async (request): Promise<ToolOutputDto> => {
    const user = requireUser(request)
    const { id, toolCallId } = request.params as { id: string; toolCallId: string }
    await loadReadable(id, user.id)

    const found = log.toolOutput(id, toolCallId)
    if (!found) throw notFound('tool_call_not_found', 'No such tool call in this conversation.')
    return { toolCallId, output: found.output }
  })

  /** File changes made by a tool call, for panel history. Reconstructed from the native payload retained in the journal (invariant I3: the relevant CLI adapter reads it). Past turns have no git diff to query because disk state has continued changing. */
  app.get('/api/conversations/:id/edits/:toolCallId', async (request): Promise<EditDiffDto> => {
    const user = requireUser(request)
    const { id, toolCallId } = request.params as { id: string; toolCallId: string }
    const { path } = editDiffQuerySchema.parse(request.query)

    const conversation = await loadReadable(id, user.id)
    return registry.adapter(conversation.agent).describeEdit({
      log,
      conversationId: id,
      toolCallId,
      cwd: sessions.workingDirectory(id),
      path,
    })
  })

  app.patch('/api/conversations/:id', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = updateConversationBodySchema.parse(request.body)
    const conversation = await loadWritable(id, user.id)

    const patch: Partial<ConversationRow> = {}
    if (body.title !== undefined) {
      patch.title = body.title.trim()
      patch.titleSetByUser = true
      patch.titleSetByAgent = false
    }
    if (body.pinned !== undefined) patch.pinned = body.pinned
    if (body.archived !== undefined) patch.archivedAt = body.archived ? Date.now() : null
    // Archived conversations have no turns left to undo: remove their snapshots from git.
    if (body.archived === true && conversation.archivedAt === null) detach(sessions.dropCheckpoints(id), 'checkpoint cleanup on archive')

    if (body.cardId !== undefined) {
      if (body.cardId) {
        if (!conversation.projectId) throw badRequest('personal_project_target', 'Personal discussions cannot be attached to a project card.')
        assertCardInProject(ctx, body.cardId, conversation.projectId)
      }
      patch.cardId = body.cardId
      // Attaching later does not advance the card: the action says this session already
      // worked on this task, rather than launching anything.
    }

    if (body.config !== undefined) {
      if (body.config.agent !== conversation.agent) {
        throw badRequest('config_agent_immutable', 'The CLI of a conversation cannot change.')
      }
      patch.config = JSON.stringify(body.config)
    }

    if (Object.keys(patch).length > 0) {
      ctx.db.update(conversations).set(patch).where(eq(conversations.id, id)).run()
    }

    // The SDK applies model, effort and permission-mode changes live, preserving session
    // context. The manager handles and reports fallback restarts.
    if (body.config !== undefined) await sessions.reloadConfig(id)

    return { ok: true }
  })

  app.delete('/api/conversations/:id', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await loadWritable(id, user.id)
    await deleteConversation(ctx.db, sessions, attachments, id)
    return reply.status(204).send()
  })

  app.post('/api/conversations/:id/messages', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = sendMessageBodySchema.parse(request.body)
    const conversation = await loadWritable(id, user.id)
    // The receipt is checked here rather than in deliverMessage: only the interface names its
    // own message ids and retries them after a lost response, and a retry must answer before its
    // attachments, claimed by the first send, are resolved again.
    if (hasMessageReceipt(ctx.db, id, body.clientMessageId, body, 'send')) return reply.status(202).send({ accepted: true })

    // An archived conversation comes back to the list: see conversations/send.ts.
    const files = resolveAttachments(user.id, body.attachmentIds)
    await deliverMessage({ db: ctx.db, sessions }, conversation, {
      clientMessageId: body.clientMessageId, text: body.text, attachments: files, mentions: body.mentions, skills: body.skills, voice: body.voice,
    }, { origin: 'user', mode: 'send' })

    return reply.status(202).send({ accepted: true })
  })

  /** Steers the current turn. Distinct from `/messages`, which queues during turns: these actions produce different results and users must choose which applies. Return rejections unchanged rather than falling back to the queue. */
  app.post('/api/conversations/:id/steer', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = steerBodySchema.parse(request.body)
    const conversation = await loadWritable(id, user.id)

    if (hasMessageReceipt(ctx.db, id, body.clientMessageId, body, 'steer')) return reply.status(202).send({ accepted: true })
    // A conversation archived mid-turn still runs; steering it is a write like a send and brings
    // it back the same way.
    const files = resolveAttachments(user.id, body.attachmentIds)
    const steered = await deliverMessage({ db: ctx.db, sessions }, conversation, {
      clientMessageId: body.clientMessageId, text: body.text, attachments: files, mentions: body.mentions, skills: body.skills, voice: body.voice,
    }, { origin: 'user', mode: 'steer' })
    if (!steered) {
      throw badRequest(
        'steer_unavailable',
        'No turn in progress to steer, or this CLI does not support it.',
      )
    }

    return reply.status(202).send({ accepted: true })
  })

  /**
   * A side question (the CLIs' `/btw`): answered from the session's context, nothing journaled
   * but the tokens where the CLI reports them. Owner only, like a message: it spends the owner's
   * quota and may resume their CLI. Closing the panel drops the request, and the CLI stops where
   * it can.
   */
  app.post('/api/conversations/:id/side-question', async (request, reply): Promise<SideQuestionAnswerDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = sideQuestionBodySchema.parse(request.body)
    await loadWritable(id, user.id)

    const gone = new AbortController()
    reply.raw.on('close', () => gone.abort())
    return { answer: await sessions.askSideQuestion(id, body.question, body.history, gone.signal) }
  })

  /** Asks the agent to summarize the conversation to free context. */
  app.post('/api/conversations/:id/compact', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await loadWritable(id, user.id)

    if (!(await sessions.compact(id))) {
      throw badRequest('compact_unsupported', 'This CLI does not support compaction.')
    }
    return reply.status(202).send({ accepted: true })
  })

  /** Retries an MCP server the CLI reported as failed. The new state is not in the response: it arrives through the journal's next `mcp.updated` event. */
  app.post('/api/conversations/:id/mcp/:name/reconnect', async (request, reply) => {
    const user = requireUser(request)
    const { id, name } = request.params as { id: string; name: string }
    await loadWritable(id, user.id)

    if (!(await sessions.reconnectMcpServer(id, name))) {
      throw badRequest('mcp_reconnect_unsupported', 'This CLI cannot reconnect an MCP server without a restart.')
    }
    return reply.status(202).send({ accepted: true })
  })

  /** Stops background work (command, workflow, watch) without affecting the turn. Completion is not in the response: it arrives through the journal's next `background.updated` event. */
  app.post('/api/conversations/:id/background/:taskId/stop', async (request, reply) => {
    const user = requireUser(request)
    const { id, taskId } = request.params as { id: string; taskId: string }
    await loadWritable(id, user.id)

    if (!(await sessions.stopBackgroundTask(id, taskId))) {
      throw badRequest(
        'background_stop_unavailable',
        'No running session holds this task, or this CLI cannot stop background work.',
      )
    }
    return reply.status(202).send({ accepted: true })
  })

  /**
   * Allows once an action the automatic review denied (Codex `auto_review`), named by its review.
   * Owner only, like sending a message: it ends in one. The new state arrives
   * through the journal (`codex_auto_review_allowed`, then the message asking the agent to retry).
   */
  app.post('/api/conversations/:id/auto-review/:reviewId/allow', async (request, reply) => {
    const user = requireUser(request)
    const { id, reviewId } = request.params as { id: string; reviewId: string }
    await loadWritable(id, user.id)

    await sessions.allowDeniedAction(id, reviewId)
    return reply.status(202).send({ accepted: true })
  })

  /** Tail of a background shell's output, polled by the panel while a row is open. Reading only: project members may follow it. */
  app.get('/api/conversations/:id/background/:taskId/output', async (request) => {
    const user = requireUser(request)
    const { id, taskId } = request.params as { id: string; taskId: string }
    await loadReadable(id, user.id)

    const output = await sessions.readBackgroundTaskOutput(id, taskId)
    if (!output) {
      throw notFound(
        'background_output_unavailable',
        'No running session holds this task, or this CLI cannot read its output.',
      )
    }
    return output
  })

  /**
   * End of a workflow agent's thread, read from its transcript: the CLI streams none of it. Polled
   * by the panel while the agent runs. Reading only: project members may follow it.
   */
  app.get('/api/conversations/:id/workflow-agents/:agentId/thread', async (request) => {
    const user = requireUser(request)
    const { id, agentId } = request.params as { id: string; agentId: string }
    const { limit, version } = request.query as { limit?: string; version?: string }
    const conversation = await loadReadable(id, user.id)
    if (conversation.agent !== 'claude' || !conversation.agentSessionId) return { unchanged: false, items: null, earlier: 0, version: 0 }
    const count = Math.min(Math.max(Number(limit) || 300, 1), 5000)
    const known = version === undefined || version === '' ? null : Number(version)
    return readWorkflowAgentThread(resolveConversationCwd(ctx.db, conversation), conversation.agentSessionId, agentId, count, Number.isFinite(known) ? known : null)
  })

  app.post('/api/conversations/:id/interrupt', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await loadWritable(id, user.id)
    await sessions.interrupt(id)
    // Stopping token-created tasks here would leave callers waiting forever for
    // completion: `task.stopped` webhooks notify them.
    webhooks.taskStopped(id, { kind: 'user', id: user.id, label: user.displayName })
    return reply.status(204).send()
  })

  app.post('/api/conversations/:id/permissions/:requestId', async (request) => {
    const user = requireUser(request)
    const { id, requestId } = request.params as { id: string; requestId: string }
    const body = permissionDecisionBodySchema.parse(request.body)
    await loadWritable(id, user.id)

    if (!sessions.hasPendingPermission(id, requestId)) {
      throw notFound('permission_request_not_found', 'Permission request not found.')
    }

    const resolved = sessions.resolvePermission(id, requestId, {
      decision: body.decision,
      scope: body.scope,
      decidedBy: user.id,
    })
    if (!resolved) {
      // Sessions may stop between rendering and clicking: say so explicitly rather
      // than leave the UI waiting for a response that will never arrive.
      throw badRequest('permission_expired', 'This request has expired, the session has ended.')
    }
    return { ok: true }
  })

  /** Answers an agent question. Unlike permissions, state lives only in the runner: the journal retains its trace, and requests no longer pending there have nobody listening. */
  app.post('/api/conversations/:id/questions/:requestId', async (request) => {
    const user = requireUser(request)
    const { id, requestId } = request.params as { id: string; requestId: string }
    const body = questionAnswerBodySchema.parse(request.body)
    await loadWritable(id, user.id)

    const answered = await sessions.answerQuestion(id, requestId, {
      status: body.status,
      answers: body.answers,
      decidedBy: user.id,
    })
    if (!answered) {
      throw badRequest('question_expired', 'This question is no longer awaiting an answer.')
    }
    return { ok: true }
  })

  /** Removes a queued message not yet sent to the CLI. */
  app.delete('/api/conversations/:id/queue/:queueId', async (request, reply) => {
    const user = requireUser(request)
    const { id, queueId } = request.params as { id: string; queueId: string }
    await loadWritable(id, user.id)

    if (!sessions.cancelQueued(id, queueId)) {
      throw badRequest('queue_entry_gone', 'This message has already been sent.')
    }
    return reply.status(204).send()
  })

  app.post('/api/conversations/:id/queue/:queueId/resume', async (request, reply) => {
    const user = requireUser(request)
    const { id, queueId } = request.params as { id: string; queueId: string }
    await loadWritable(id, user.id)
    const { recoveryToken } = resumeQueuedBodySchema.parse(request.body)
    if (!sessions.resumeQueued(id, queueId, recoveryToken)) throw badRequest('queue_entry_gone', 'This message has already been sent.')
    return reply.status(202).send({ accepted: true })
  })

  /** Sends a pending message into the current turn. Counterpart to `DELETE` on the same entry: the message is already written and queued; this only chooses when the agent reads it. */
  app.post('/api/conversations/:id/queue/:queueId/steer', async (request, reply) => {
    const user = requireUser(request)
    const { id, queueId } = request.params as { id: string; queueId: string }
    await loadWritable(id, user.id)

    const outcome = await sessions.steerQueued(id, queueId)
    if (outcome === 'gone') {
      throw badRequest('queue_entry_gone', 'This message has already been sent.')
    }
    if (outcome === 'unavailable') {
      throw badRequest(
        'steer_unavailable',
        'No turn in progress to steer, or this CLI does not support it.',
      )
    }

    return reply.status(202).send({ accepted: true })
  })

  app.post('/api/conversations/:id/elicitations/:requestId', async (request) => {
    const user = requireUser(request)
    const { id, requestId } = request.params as { id: string; requestId: string }
    const body = elicitationAnswerBodySchema.parse(request.body)
    await loadWritable(id, user.id)

    const resolved = sessions.resolveElicitation(id, requestId, {
      action: body.action,
      content: body.content,
      decidedBy: user.id,
    })
    if (!resolved) {
      throw badRequest('elicitation_expired', 'This request is no longer awaiting an answer.')
    }
    return { ok: true }
  })

  app.post('/api/conversations/:id/plans/:requestId', async (request) => {
    const user = requireUser(request)
    const { id, requestId } = request.params as { id: string; requestId: string }
    const body = planDecisionBodySchema.parse(request.body)
    await loadWritable(id, user.id)

    const reviewed = sessions.reviewPlan(id, requestId, {
      decision: body.decision,
      followUpMode: body.followUpMode,
      decidedBy: user.id,
    })
    if (!reviewed) {
      throw badRequest('plan_expired', 'This plan is no longer awaiting a decision.')
    }
    return { ok: true }
  })
}

/**
 * Current status and progress for the WebSocket subscription snapshot: the same row-backed part as
 * status pushes, so a snapshot never takes back what a push gave (the cost, with `prices`).
 */
export function readConversationState(
  ctx: AppContext,
  conversationId: string,
  prices: PriceCatalog | null = null,
): { status: ConversationStatus; lastNotableSeq: number; metrics: ConversationMetrics } | null {
  const row = ctx.db
    .select({ status: conversations.status })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .get()

  if (!row) return null
  return { status: row.status, ...statusSnapshot(ctx.db, conversationId, prices) }
}

/** Conversations visible to a user for WebSocket subscriptions. */
export function canReadConversation(ctx: AppContext, conversationId: string, userId: string): boolean {
  const row = ctx.db
    .select({ ownerId: projects.ownerId, visibility: projects.visibility })
    .from(conversations)
    .leftJoin(projects, eq(projects.id, conversations.projectId))
    .where(
      and(
        eq(conversations.id, conversationId),
        readableConversationFilter(userId),
      ),
    )
    .get()
  return row !== undefined
}

import { assertWorktreeBelongs } from '../../workspace.js'
import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  apiIdempotency,
  apiTaskOptions,
  conversations,
  projects,
  type ApiTokenRow,
  type ConversationRow,
} from '@sillage/db'
import {
  DEFAULT_REPLY_DEADLINE_SEC,
  UNREADABLE_HEADER,
  V1_NOISY_EVENT_TYPES,
  createTaskBodySchema,
  taskEventsQuerySchema,
  taskListQuerySchema,
  taskMessageBodySchema,
  taskReplyBodySchema,
  taskSteerBodySchema,
  type TaskEventsPageDto,
} from '@sillage/protocol'
import { mcpPermissions } from '../../auth/api-tokens.js'
import { createConversation } from '../../conversations/create.js'
import { deliverMessage } from '../../conversations/send.js'
import { listReadable, readStoredConfig } from '../../conversations/stored-config.js'
import { readableProjectsFilter } from '../../projects/access.js'
import { assertSessionExecution } from '../../sessions/external-permissions.js'
import { replyToPrompt, type PromptReply } from '../../sessions/prompt-replies.js'
import { readUserSettings } from '../../settings/user-settings.js'
import type { Services } from '../../composition.js'
import type { AppContext } from '../context.js'
import { badRequest, conflict, notFound } from '../errors.js'
import { parseQuery } from '../query.js'
import { requireScope } from '../require-user.js'
import {
  allowedProjectIds,
  loadProjectForToken,
  loadTaskForToken,
  publicBaseUrl,
} from './access.js'
import { resolveTaskConfig } from './config.js'
import { taskToDto, taskToSummaryDto } from './task-view.js'
import { isMcpRequest } from './tool-operations.js'

const NOISY = new Set<string>(V1_NOISY_EVENT_TYPES)

/** Byte bound of an events page, like the interface's replay pages. */
const V1_PAGE_BYTES = 16 * 1024 * 1024

export function registerTaskRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  { log, sessions, events, registry, webhooks }: Pick<Services, 'log' | 'sessions' | 'events' | 'registry' | 'webhooks'>,
): void {
  const view = (request: FastifyRequest, row: ConversationRow) =>
    taskToDto(log, row, publicBaseUrl(ctx, request))
  const deps = { db: ctx.db, sessions, events }

  /**
   * Lists apply both token filters, never just one.
   *
   * Conversation ownership alone is insufficient: a project-restricted token
   * shared with a third party would otherwise reveal titles and last messages
   * from all its owner's conversations under `scope=user`, even though
   * `GET /tasks/:id` rejects them. The list must enforce the same restrictions.
   */
  const listTasks = (
    request: FastifyRequest,
    reply: FastifyReply,
    token: ApiTokenRow,
    filter: {
      userId: string
      projectId?: string
      status?: ConversationRow['status']
      scope: 'token' | 'user'
    },
  ) => {
    const allowed = allowedProjectIds(token)
    const permissions = mcpPermissions(token)
    const ownOnly = filter.scope === 'token' || (permissions && !permissions.includes('mcp:history'))

    const rows = ctx.db
      .select({ conversation: conversations })
      .from(conversations)
      .innerJoin(projects, eq(projects.id, conversations.projectId))
      .where(
        and(
          eq(conversations.userId, filter.userId),
          isNull(conversations.archivedAt),
          // The rule loadTaskForToken applies to one task: a member's task drops out of the list
          // once the owner stops sharing its project, and archived projects stay hidden.
          readableProjectsFilter(filter.userId, { includeArchived: false }),
          allowed.length > 0 ? inArray(projects.id, allowed) : undefined,
          ownOnly ? eq(conversations.createdByTokenId, token.id) : undefined,
          filter.projectId ? eq(conversations.projectId, filter.projectId) : undefined,
          filter.status ? eq(conversations.status, filter.status) : undefined,
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .all()

    return listReadable(rows, ({ conversation }) => {
      // Summaries carry no configuration: nothing else would notice a task no other route can open.
      readStoredConfig('conversation', conversation.config)
      return taskToSummaryDto(conversation, publicBaseUrl(ctx, request))
    }, (count) => reply.header(UNREADABLE_HEADER, count))
  }

  /**
   * Starts a task.
   *
   * A prompt suffices. resolveTaskConfig applies the same model selection
   * and limits as the MCP session tools.
   */
  app.post('/api/v1/projects/:id/tasks', async (request, reply) => {
    const { token, user } = requireScope(request, 'tasks:write')
    const { id } = request.params as { id: string }
    const body = createTaskBodySchema.parse(request.body)
    const project = loadProjectForToken(ctx, token, user.id, id)

    /**
     * Idempotency cannot rely on the five-minute in-memory send deduplication:
     * a later retry would create another conversation. The key is optional but
     * repeated keys return the original result.
     *
     * Reserve before creation, which launches a CLI and takes seconds; otherwise
     * simultaneous calls would both assume they were first. The losing caller
     * reads the reservation instead of opening another conversation.
     */
    const header = request.headers['idempotency-key']
    const idempotencyKey = typeof header === 'string' && header.length > 0 ? header : null

    if (idempotencyKey) {
      const claimed = ctx.db
        .insert(apiIdempotency)
        .values({
          tokenId: token.id,
          key: idempotencyKey,
          conversationId: null,
          createdAt: Date.now(),
        })
        .onConflictDoNothing()
        .run()

      if (claimed.changes === 0) {
        const seen = ctx.db
          .select({ conversationId: apiIdempotency.conversationId })
          .from(apiIdempotency)
          .where(and(eq(apiIdempotency.tokenId, token.id), eq(apiIdempotency.key, idempotencyKey)))
          .get()

        const existing = seen?.conversationId
          ? ctx.db.select().from(conversations).where(eq(conversations.id, seen.conversationId)).get()
          : undefined

        if (existing) return reply.status(200).send(view(request, existing))
        throw conflict(
          'idempotency_in_flight',
          'A task with this Idempotency-Key is still being created.',
        )
      }
    }

    let row
    try {
      if (body.worktreeId) assertWorktreeBelongs(ctx.db, id, body.worktreeId)
      const { agent, config } = await resolveTaskConfig(
        registry,
        token,
        project,
        body,
        readUserSettings(ctx.db, user.id).agentDefaults,
        (config) => sessions.modelsFor(user.id, config),
      )

      const clientMessageId = randomUUID()
      row = await createConversation(deps, {
        projectId: id,
        userId: user.id,
        agent,
        config,
        worktreeId: body.worktreeId,
        // The board belongs to the interface: the machine API does not attach cards.
        cardId: null,
        title: body.title,
        origin: { tokenId: token.id, label: token.label, transport: isMcpRequest(request) ? 'mcp' : 'rest' },
        firstMessage: {
          clientMessageId,
          text: body.prompt,
          attachments: [],
          mentions: [],
          skills: [],
        },
      })

      // After creation: options reference the conversation, and failed creation
      // must not leave an orphaned row.
      ctx.db
        .insert(apiTaskOptions)
        .values({
          conversationId: row.id,
          webhookUrl: body.webhookUrl ?? null,
          replyDeadlineSec: body.replyDeadlineSec ?? DEFAULT_REPLY_DEADLINE_SEC,
        })
        .run()
      webhooks.trackMessage(row.id, clientMessageId)
    } catch (err) {
      // Remove reservations that created nothing, otherwise the same key stays stuck
      // in 'creating' and the caller can never retry.
      if (idempotencyKey) {
        ctx.db
          .delete(apiIdempotency)
          .where(and(eq(apiIdempotency.tokenId, token.id), eq(apiIdempotency.key, idempotencyKey)))
          .run()
      }
      throw err
    }

    if (idempotencyKey) {
      ctx.db
        .update(apiIdempotency)
        .set({ conversationId: row.id })
        .where(and(eq(apiIdempotency.tokenId, token.id), eq(apiIdempotency.key, idempotencyKey)))
        .run()
    }

    return reply.status(201).send(view(request, row))
  })

  app.get('/api/v1/projects/:id/tasks', async (request, reply) => {
    const { token, user } = requireScope(request, 'tasks:read')
    const { id } = request.params as { id: string }
    loadProjectForToken(ctx, token, user.id, id)
    const query = parseQuery(taskListQuerySchema, request)

    return listTasks(request, reply, token, {
      userId: user.id,
      projectId: id,
      status: query.status,
      scope: query.scope,
    })
  })

  /** Cross-project view of everything launched by the caller. */
  app.get('/api/v1/tasks', async (request, reply) => {
    const { token, user } = requireScope(request, 'tasks:read')
    const query = parseQuery(taskListQuerySchema, request)
    if (query.projectId) loadProjectForToken(ctx, token, user.id, query.projectId)

    return listTasks(request, reply, token, {
      userId: user.id,
      projectId: query.projectId,
      status: query.status,
      scope: query.scope,
    })
  })

  app.get('/api/v1/tasks/:id', async (request) => {
    const { token, user } = requireScope(request, 'tasks:read')
    const { id } = request.params as { id: string }
    return view(request, loadTaskForToken(ctx, token, user.id, id, 'read'))
  })

  /**
   * Journal for callers needing details omitted from the folded view.
   *
   * Deltas are excluded by default: token-level entries would overwhelm polling
   * clients without adding information beyond the tool call producing them.
   */
  app.get('/api/v1/tasks/:id/events', async (request) => {
    const { token, user } = requireScope(request, 'tasks:read')
    const { id } = request.params as { id: string }
    const query = parseQuery(taskEventsQuerySchema, request)
    const task = loadTaskForToken(ctx, token, user.id, id, 'read')

    const wanted = query.types
      ? [...new Set(query.types.split(',').map((type) => type.trim()).filter(Boolean))]
      : null

    // Filter in SQL and bound the page in bytes: a few hundred complete tool events can weigh
    // more than the daemon heap. Events stay complete, as the API promises; a page holds at
    // least one, however large. Ask for one extra entry to tell whether more remain: a full
    // page alone would promise another page whenever the total is an exact multiple.
    const page = log.readForReplay(id, query.after, {
      rows: query.limit + 1,
      bytes: V1_PAGE_BYTES,
      stored: true,
      unfiltered: true,
      ...(wanted ? { onlyTypes: wanted } : { exceptTypes: [...NOISY] }),
    })
    const hasMore = page.entries.length > query.limit || page.cut
    const kept = page.entries.slice(0, query.limit)

    const payload: TaskEventsPageDto = {
      taskId: id,
      events: kept.map((entry) => ({ seq: entry.seq, ts: entry.ts, event: entry.event })),
      // Past everything examined, so a filtered read never loops on an unchanged cursor.
      nextAfter: kept.at(-1)?.seq ?? (hasMore ? query.after : Math.max(query.after, page.nextAfter, task.lastSeq)),
      hasMore,
    }
    return payload
  })

  /**
   * Restarts a task or resumes it after stopping, restoring the CLI context. The key writes as the
   * task's owner, so an archived task comes back to its list like a message typed in the interface
   * (conversations/send.ts).
   */
  app.post('/api/v1/tasks/:id/messages', async (request, reply) => {
    const { token, user } = requireScope(request, 'tasks:write')
    const { id } = request.params as { id: string }
    const body = taskMessageBodySchema.parse(request.body)
    const target = loadTaskForToken(ctx, token, user.id, id, 'control')
    assertSessionExecution(ctx.db, token, target)

    const clientMessageId = randomUUID()
    await deliverMessage(deps, target, { clientMessageId, text: body.prompt }, { origin: 'api', mode: 'send' })
    // Return this to the caller AND retain it for correlation: the next turn's
    // `task.completed` webhook carries the same identifier.
    webhooks.trackMessage(id, clientMessageId)
    return reply.status(202).send({ accepted: true, clientMessageId })
  })

  /**
   * Steers the current turn.
   *
   * Steering only exists during a turn, and machine callers can lose the race:
   * they read `running`, send, and the turn has just ended. `onMissedTurn: queue`
   * then falls back to an ordinary message so the text is not lost. Either delivery
   * brings an archived task back, as a message does; a missed steer with `fail`
   * wrote nothing and leaves it archived.
   */
  app.post('/api/v1/tasks/:id/steer', async (request, reply) => {
    const { token, user } = requireScope(request, 'tasks:write')
    const { id } = request.params as { id: string }
    const body = taskSteerBodySchema.parse(request.body)
    const target = loadTaskForToken(ctx, token, user.id, id, 'control')
    assertSessionExecution(ctx.db, token, target)

    const clientMessageId = randomUUID()
    const message = { clientMessageId, text: body.prompt }
    const steered = await deliverMessage(deps, target, message, { origin: 'api', mode: 'steer' })
    if (steered) {
      webhooks.trackMessage(id, clientMessageId)
      return reply.status(202).send({ accepted: true, applied: 'steer', clientMessageId })
    }

    if (body.onMissedTurn === 'fail') {
      throw badRequest(
        'steer_unavailable',
        'No turn in progress to steer, or this CLI does not support it.',
      )
    }

    await deliverMessage(deps, target, message, { origin: 'api', mode: 'send' })
    webhooks.trackMessage(id, clientMessageId)
    return reply.status(202).send({ accepted: true, applied: 'message', clientMessageId })
  })

  /**
   * Stops the current turn. A simple message resumes the task: the CLI restarts
   * its native session with the existing context.
   */
  app.post('/api/v1/tasks/:id/interrupt', async (request, reply) => {
    const { token, user } = requireScope(request, 'tasks:write')
    const { id } = request.params as { id: string }
    loadTaskForToken(ctx, token, user.id, id, 'control')

    await sessions.interrupt(id)
    // Emit nothing when the author is the original token: it already knows.
    webhooks.taskStopped(id, { kind: 'token', id: token.id, label: token.label })
    return reply.status(202).send({ accepted: true })
  })

  /**
   * Answers a request, using one route for all four types.
   *
   * This is v1's main usability gain: machine clients need not choose among four
   * REST paths. The body declares the expected type; mismatches are rejected
   * rather than interpreted. A `permission` response must never answer a request
   * that has become a question.
   */
  app.post('/api/v1/tasks/:id/replies/:requestId', async (request) => {
    const { token, user } = requireScope(request, 'tasks:write')
    const { id, requestId } = request.params as { id: string; requestId: string }
    const body = taskReplyBodySchema.parse(request.body)
    const target = loadTaskForToken(ctx, token, user.id, id, 'control')
    assertSessionExecution(ctx.db, token, target)

    // Use the user ID, as an interface click would: the journal's `decidedBy` names an account,
    // and tokens borrow their owner's identity rather than create another. The task origin marker
    // already records that an agent is driving it.
    const decidedBy = user.id
    const reply = ((): PromptReply => {
      switch (body.kind) {
        case 'permission': return { kind: 'permission', decision: { decision: body.decision, scope: body.scope, option: body.option, decidedBy } }
        case 'question': return { kind: 'question', answer: { status: body.status, answers: body.answers, decidedBy } }
        case 'plan': return { kind: 'plan', review: { decision: body.decision, followUpMode: body.followUpMode, decidedBy } }
        case 'elicitation': return { kind: 'elicitation', answer: { action: body.action, content: body.content, decidedBy } }
      }
    })()

    const outcome = await replyToPrompt(log, sessions, id, requestId, reply)
    if (!outcome.answered) {
      switch (outcome.reason) {
        case 'not_open':
          throw notFound('reply_request_not_found', 'No open request with this id on this task.')
        case 'other_kind':
          throw badRequest('reply_kind_mismatch', 'This request is a {kind}, not a {sent}.', { kind: outcome.kind, sent: body.kind })
        case 'gone':
          // The journal still says open but the runner has died.
          throw badRequest('reply_expired', 'This request has expired, the session has ended.')
      }
    }
    return { ok: true }
  })
}

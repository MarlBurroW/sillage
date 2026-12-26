import { basename } from 'node:path'
import { toAttachmentDto, type AttachmentStore } from '../../attachments/store.js'
import { randomUUID } from 'node:crypto'
import { and, count, eq, inArray, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { BoardSync } from '../../board/board-sync.js'
import {
  attachments,
  cardIssues,
  cardNotes,
  cardRefs,
  cards,
  conversations,
  projects,
  users,
  worktrees,
  writeTransaction,
  type CardRow,
  type ProjectRow,
} from '@sillage/db'
import {
  MAX_ATTACHMENT_BYTES,
  cardTagSettingsBodySchema,
  createCardBodySchema,
  createCardTagBodySchema,
  mergeCardTagBodySchema,
  updateCardTagBodySchema,
  createCardRelationBodySchema,
  createCardNoteBodySchema,
  reorderCardsBodySchema,
  updateCardBodySchema,
  type CardConversationDto,
  type CardDto,
  type CardExternalDto,
  type CardLinkDto,
} from '@sillage/protocol'
import type { AppContext } from '../context.js'
import { badRequest, conflict, forbidden, notFound } from '../errors.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'
import { createCard, readNotes, updateCard } from '../../board/cards.js'
import { linkCards, listCardRelations, unlinkCards } from '../../board/card-relations.js'
import { createTag, deleteTag, loadTag, mergeTags, readTagCatalog, setCardTags, tagsOfCards, updateTag } from '../../board/card-tags.js'
import { assertTopicInProject } from '../../topics/topics.js'
import { pullsOfCards } from '../../pull-requests/work.js'
import { requireReadableProject } from '../../projects/access.js'

const MENTION_LIMIT = 20
const mentionsQuerySchema = z.object({ q: z.string().optional() })

/**
 * Board cards represent project work, separate from the conversations doing it.
 *
 * This file derives no state. A card's column is a deliberate position changed
 * only by an action; activity comes from attached conversations and merge status
 * from git, both outside this table. The sole automatic transition, `todo` to
 * `in_progress` on session launch, lives in conversation creation because sending
 * a message triggers it, not observing an active session.
 */
export function registerCardRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  store: AttachmentStore,
  /** Optional in tests that do not use it; the board remains disconnected. */
  board?: BoardSync,
): void {
  const loadProject = (projectId: string, userId: string): ProjectRow => requireReadableProject(ctx.db, projectId, userId, { archived: 'include' })

  const loadCard = (cardId: string, userId: string): { card: CardRow; project: ProjectRow } => {
    const card = ctx.db.select().from(cards).where(eq(cards.id, cardId)).get()
    if (!card) throw notFound('card_not_found', 'Card not found.')
    return { card, project: loadProject(card.projectId, userId) }
  }

  /**
   * Assembles project cards with a small number of queries.
   *
   * Read conversations and references in bulk rather than per card: otherwise
   * a thirty-card board would require ninety queries for one screen.
   */
  const buildDtos = (projectId: string, rows: CardRow[]): CardDto[] => {
    if (rows.length === 0) return []
    const ids = rows.map((row) => row.id)

    const attached = ctx.db
      .select({
        cardId: conversations.cardId,
        id: conversations.id,
        title: conversations.title,
        agent: conversations.agent,
        status: conversations.status,
        costUsd: conversations.costUsd,
        worktreeId: conversations.worktreeId,
        worktreeName: worktrees.name,
        topicId: conversations.topicId,
        archivedAt: conversations.archivedAt,
        createdAt: conversations.createdAt,
      })
      .from(conversations)
      .leftJoin(worktrees, eq(worktrees.id, conversations.worktreeId))
      .where(inArray(conversations.cardId, ids))
      .orderBy(conversations.createdAt)
      .all()

    const sessions = new Map<string, CardConversationDto[]>()
    for (const row of attached) {
      if (!row.cardId) continue
      const list = sessions.get(row.cardId) ?? []
      list.push({
        id: row.id,
        title: row.title,
        agent: row.agent,
        status: row.status,
        costUsd: row.costUsd,
        worktreeId: row.worktreeId,
        worktreeName: row.worktreeName,
        topicId: row.topicId,
        archivedAt: row.archivedAt,
        createdAt: row.createdAt,
      })
      sessions.set(row.cardId, list)
    }

    const links = ctx.db
      .select({
        sourceId: cardRefs.sourceId,
        targetId: cardRefs.targetId,
        id: cards.id,
        number: cards.number,
        title: cards.title,
        column: cards.column,
      })
      .from(cardRefs)
      .innerJoin(cards, eq(cards.id, cardRefs.targetId))
      .where(inArray(cardRefs.sourceId, ids))
      .orderBy(cards.number)
      .all()

    const backlinks = ctx.db
      .select({
        sourceId: cardRefs.sourceId,
        targetId: cardRefs.targetId,
        id: cards.id,
        number: cards.number,
        title: cards.title,
        column: cards.column,
      })
      .from(cardRefs)
      .innerJoin(cards, eq(cards.id, cardRefs.sourceId))
      .where(inArray(cardRefs.targetId, ids))
      .orderBy(cards.number)
      .all()

    const group = (
      list: typeof links,
      key: (row: (typeof links)[number]) => string,
    ): Map<string, CardLinkDto[]> => {
      const grouped = new Map<string, CardLinkDto[]>()
      for (const row of list) {
        const bucket = grouped.get(key(row)) ?? []
        bucket.push({ id: row.id, number: row.number, title: row.title, column: row.column })
        grouped.set(key(row), bucket)
      }
      return grouped
    }

    const outgoing = group(links, (row) => row.sourceId)
    const incoming = group(backlinks, (row) => row.targetId)

    const notes = new Map(
      ctx.db
        .select({ cardId: cardNotes.cardId, total: count() })
        .from(cardNotes)
        .where(inArray(cardNotes.cardId, ids))
        .groupBy(cardNotes.cardId)
        .all()
        .map((row) => [row.cardId, row.total]),
    )

    const files = new Map(ctx.db.select({ cardId: attachments.cardId, total: count() })
      .from(attachments).where(inArray(attachments.cardId, ids)).groupBy(attachments.cardId)
      .all().map((row) => [row.cardId, row.total]))

    const issues = new Map(
      ctx.db
        .select()
        .from(cardIssues)
        .where(inArray(cardIssues.cardId, ids))
        .all()
        .map((row): [string, CardExternalDto] => [
          row.cardId,
          {
            provider: row.provider,
            number: row.number,
            url: row.url,
            author: row.author,
            labels: parseJsonList(row.labels),
            state: row.state,
            detached: row.detached,
          },
        ]),
    )

    const tags = tagsOfCards(ctx.db, ids)
    const pulls = pullsOfCards(ctx.db, ids)

    const authors = new Map(
      ctx.db
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(
          inArray(
            users.id,
            rows.map((row) => row.createdBy),
          ),
        )
        .all()
        .map((row) => [row.id, row.displayName]),
    )

    return rows.map((row) => ({
      id: row.id,
      projectId,
      number: row.number,
      title: row.title,
      description: row.description,
      column: row.column,
      position: row.position,
      createdBy: row.createdBy,
      createdByName: authors.get(row.createdBy) ?? '',
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      // Cards created before the migration and never touched have none:
      // their creation time remains their arrival time.
      columnEnteredAt: row.columnEnteredAt ?? row.createdAt,
      conversations: sessions.get(row.id) ?? [],
      noteCount: notes.get(row.id) ?? 0,
      attachmentCount: files.get(row.id) ?? 0,
      references: outgoing.get(row.id) ?? [],
      referencedBy: incoming.get(row.id) ?? [],
      external: issues.get(row.id) ?? null,
      pulls: pulls.get(row.id) ?? [],
      tags: tags.get(row.id) ?? [],
      topicId: row.topicId,
    }))
  }

  const readCard = (cardId: string, projectId: string): CardDto => {
    const row = ctx.db.select().from(cards).where(eq(cards.id, cardId)).get()
    if (!row) throw notFound('card_not_found', 'Card not found.')
    const [dto] = buildDtos(projectId, [row])
    if (!dto) throw notFound('card_not_found', 'Card not found.')
    return dto
  }

  app.get('/api/projects/:id/cards', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadProject(id, user.id)

    const rows = ctx.db
      .select()
      .from(cards)
      .where(eq(cards.projectId, id))
      .orderBy(cards.position, cards.number)
      .all()

    return buildDtos(id, rows)
  })

  /**
   * Referencable cards for composer `#` completion.
   *
   * Separate from the board list, which includes each card's sessions and
   * backlinks: unnecessary weight for a dropdown showing only numbers and titles.
   */
  app.get('/api/projects/:id/cards/mentions', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { q } = parseQuery(mentionsQuerySchema, request)
    loadProject(id, user.id)

    const query = (q ?? '').trim()
    const rows = ctx.db
      .select({ id: cards.id, number: cards.number, title: cards.title, column: cards.column })
      .from(cards)
      .where(
        query.length === 0
          ? eq(cards.projectId, id)
          : and(
              eq(cards.projectId, id),
              // Match numbers by prefix and titles by substring: entering '1' means card 1,
              // not every card whose number contains a 1.
              sql`(${cards.title} LIKE ${`%${query}%`} COLLATE NOCASE
                   OR CAST(${cards.number} AS TEXT) LIKE ${`${query}%`})`,
            ),
      )
      .orderBy(cards.number)
      .limit(MENTION_LIMIT)
      .all()

    return { cards: rows }
  })

  app.post('/api/projects/:id/cards', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { github, tagIds, topicId, ...body } = createCardBodySchema.parse(request.body)
    loadProject(id, user.id)
    assertTopicInProject(ctx.db, topicId, id)

    // Board settings decide unless explicitly overridden; disconnected boards are local.
    const link = board?.link(id)
    const row =
      board && link && (github ?? link.newCards === 'github')
        ? await board.createIssueCard(id, user.id, body)
        : createCard(ctx.db, id, user.id, body)
    if (tagIds.length > 0) setCardTags(ctx.db, row.id, id, tagIds)
    // Set after creation: a GitHub-backed card is inserted by the sync, which knows nothing of topics.
    if (topicId) updateCard(ctx.db, row, { topicId })
    return reply.status(201).send(readCard(row.id, id))
  })

  app.get('/api/cards/:id/relations', async (request) => {
    const user = requireUser(request)
    const { card } = loadCard((request.params as { id: string }).id, user.id)
    return listCardRelations(ctx.db, card.projectId, card.number)
  })

  app.post('/api/cards/:id/relations', async (request) => {
    const user = requireUser(request)
    const { card } = loadCard((request.params as { id: string }).id, user.id)
    const body = createCardRelationBodySchema.parse(request.body)
    linkCards(ctx.db, card.projectId, card.number, body.target, body.kind)
    return listCardRelations(ctx.db, card.projectId, card.number)
  })

  app.delete('/api/cards/:id/relations', async (request, reply) => {
    const user = requireUser(request)
    const { card } = loadCard((request.params as { id: string }).id, user.id)
    const body = createCardRelationBodySchema.parse(request.body)
    unlinkCards(ctx.db, card.projectId, card.number, body.target, body.kind)
    return reply.status(204).send()
  })

  app.patch('/api/cards/:id', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { tagIds, ...body } = updateCardBodySchema.parse(request.body)
    const { card } = loadCard(id, user.id)

    // Tags first: an unknown id rejects the whole request before anything else changes.
    if (tagIds !== undefined) setCardTags(ctx.db, card.id, card.projectId, tagIds)
    updateCard(ctx.db, card, body)
    // A tracked card changed: synchronization compares and sends updates to GitHub.
    board?.kick(card.projectId)

    return readCard(id, card.projectId)
  })

  app.delete('/api/cards/:id', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { card, project } = loadCard(id, user.id)

    // Project owners manage their own board; authors can undo what they created.
    // Other trusted collaborators may edit cards but cannot delete them, because
    // deletion also removes backlinks created by others.
    if (project.ownerId !== user.id && card.createdBy !== user.id) {
      throw forbidden(
        'card_delete_forbidden',
        'Only the project owner or the card author can delete it.',
      )
    }

    // The issue stays on GitHub; it only leaves this board and does not return on
    // the next synchronization.
    const issue = board?.issueOf(id)
    if (board && issue && !issue.detached) board.hideIssue(card.projectId, issue.number)

    await store.removeForCards([id])
    writeTransaction(ctx.db, (tx) => {
      // Conversations outlive their cards and become ordinary conversations again:
      // they contain real work that organizing the board must not discard.
      tx.update(conversations).set({ cardId: null }).where(eq(conversations.cardId, id)).run()
      tx.delete(cards).where(eq(cards.id, id)).run()
    })

    return reply.status(204).send()
  })

  /** Publishes a local card as an issue, or reconnects a detached card to its issue. */
  app.post('/api/cards/:id/publish', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { card } = loadCard(id, user.id)
    if (!board) throw conflict('board_not_linked', 'This board is not linked to GitHub.')
    await board.publishCard(id)
    return readCard(id, card.projectId)
  })

  /** Makes the card local again; the issue remains on GitHub and is no longer tracked. */
  app.post('/api/cards/:id/unlink', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { card } = loadCard(id, user.id)
    if (!board) throw conflict('card_not_published', 'This card is not linked to an issue.')
    board.detachCard(id)
    return readCard(id, card.projectId)
  })

  app.get('/api/cards/:id/attachments', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadCard(id, user.id)
    return ctx.db.select().from(attachments).where(eq(attachments.cardId, id))
      .orderBy(attachments.createdAt).all().map(toAttachmentDto)
  })

  app.post('/api/cards/:id/attachments', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadCard(id, user.id)
    const file = await request.file({ limits: { fileSize: MAX_ATTACHMENT_BYTES } })
    if (!file) throw badRequest('no_file', 'No file received.')
    const content = await file.toBuffer().catch(() => null)
    if (!content || file.file.truncated) throw badRequest('file_too_large', 'File is too large.')
    if (!content.byteLength) throw badRequest('empty_file', 'File is empty.')
    // Check again after reading: the ticket may have disappeared during the request.
    loadCard(id, user.id)
    const dto = await store.save({ userId: user.id, cardId: id,
      filename: basename(file.filename).slice(0, 200) || 'fichier', content })
    return reply.status(201).send(dto)
  })

  app.delete('/api/cards/:id/attachments/:attachmentId', async (request, reply) => {
    const user = requireUser(request)
    const { id, attachmentId } = request.params as { id: string; attachmentId: string }
    loadCard(id, user.id)
    const file = store.get(attachmentId)
    if (!file || file.cardId !== id) throw notFound('attachment_not_found', 'Attachment not found.')
    await store.remove(attachmentId)
    return reply.status(204).send()
  })

  app.get('/api/cards/:id/notes', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadCard(id, user.id)
    return readNotes(ctx, id)
  })

  app.post('/api/cards/:id/notes', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = createCardNoteBodySchema.parse(request.body)
    const { card } = loadCard(id, user.id)

    const issue = body.publish ? board?.issueOf(id) : undefined
    if (body.publish && (!issue || issue.detached)) {
      throw conflict('card_not_published', 'This card is not linked to an issue.')
    }

    ctx.db
      .insert(cardNotes)
      .values({
        id: randomUUID(),
        cardId: id,
        conversationId: null,
        userId: user.id,
        body: body.body,
        createdAt: Date.now(),
        publication: issue ? 'pending' : null,
      })
      .run()
    if (issue) board?.kick(card.projectId)

    return reply.status(201).send(readNotes(ctx, id))
  })

  app.delete('/api/card-notes/:id', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }

    const note = ctx.db.select().from(cardNotes).where(eq(cardNotes.id, id)).get()
    if (!note) throw notFound('card_note_not_found', 'Note not found.')
    // Project read access suffices to delete: agent notes have no human author to
    // protect, and incorrect notes must be removable without their owner, which
    // may be a process that died days ago.
    loadCard(note.cardId, user.id)
    // Delete GitHub comments on GitHub: deleting only locally would make them return
    // on their next edit and leave the conversation misleading in the meantime.
    if (note.externalId !== null) {
      throw conflict('card_note_on_github', 'This note lives on GitHub; delete it there.')
    }

    ctx.db.delete(cardNotes).where(eq(cardNotes.id, id)).run()
    return reply.status(204).send()
  })

  /**
   * Tag catalog. Any reader of the board can manage it, like cards: tags organize shared work
   * and agents of every collaborator create them too.
   */
  app.get('/api/projects/:id/card-tags', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadProject(id, user.id)
    return readTagCatalog(ctx.db, id)
  })

  app.post('/api/projects/:id/card-tags', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = createCardTagBodySchema.parse(request.body)
    loadProject(id, user.id)
    createTag(ctx.db, id, body, { userId: user.id, conversationId: null })
    return reply.status(201).send(readTagCatalog(ctx.db, id))
  })

  /** Whether agents may create tags; only the owner decides, as for other project settings. */
  app.put('/api/projects/:id/card-tags/settings', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = cardTagSettingsBodySchema.parse(request.body)
    const project = loadProject(id, user.id)
    if (project.ownerId !== user.id) throw forbidden('project_edit_forbidden', 'Only the owner can modify this project.')
    ctx.db.update(projects).set({ agentCardTags: body.agentsCanCreate }).where(eq(projects.id, id)).run()
    return readTagCatalog(ctx.db, id)
  })

  app.patch('/api/card-tags/:id', async (request) => {
    const user = requireUser(request)
    const tag = loadTag(ctx.db, (request.params as { id: string }).id)
    loadProject(tag.projectId, user.id)
    updateTag(ctx.db, tag, updateCardTagBodySchema.parse(request.body))
    return readTagCatalog(ctx.db, tag.projectId)
  })

  app.post('/api/card-tags/:id/merge', async (request) => {
    const user = requireUser(request)
    const tag = loadTag(ctx.db, (request.params as { id: string }).id)
    loadProject(tag.projectId, user.id)
    mergeTags(ctx.db, tag, mergeCardTagBodySchema.parse(request.body).into)
    return readTagCatalog(ctx.db, tag.projectId)
  })

  app.delete('/api/card-tags/:id', async (request) => {
    const user = requireUser(request)
    const tag = loadTag(ctx.db, (request.params as { id: string }).id)
    loadProject(tag.projectId, user.id)
    deleteTag(ctx.db, tag)
    return readTagCatalog(ctx.db, tag.projectId)
  })

  app.post('/api/projects/:id/cards/order', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = reorderCardsBodySchema.parse(request.body)
    loadProject(id, user.id)

    const known = new Map(
      ctx.db
        .select({ id: cards.id, column: cards.column })
        .from(cards)
        .where(eq(cards.projectId, id))
        .all()
        .map((row) => [row.id, row.column]),
    )

    const placed = new Set<string>()
    for (const group of body.columns) {
      for (const cardId of group.ids) {
        if (!known.has(cardId)) {
          throw badRequest('card_not_in_project', 'Card {id} does not belong to this project.', {
            id: cardId,
          })
        }
        if (placed.has(cardId)) {
          throw badRequest('card_placed_twice', 'Card {id} appears in two columns.', { id: cardId })
        }
        placed.add(cardId)
      }
    }

    // Rewrite whole columns: partial updates would leave omitted cards at their old
    // positions, interleaved arbitrarily among new positions, and display an order
    // that nobody requested.
    const touched = new Set(body.columns.map((group) => group.column))
    for (const [cardId, column] of known) {
      if (touched.has(column) && !placed.has(cardId)) {
        throw badRequest(
          'card_column_incomplete',
          'Reordering column {column} requires all of its cards.',
          { column },
        )
      }
    }

    const now = Date.now()
    writeTransaction(ctx.db, (tx) => {
      for (const group of body.columns) {
        group.ids.forEach((cardId, index) => {
          const patch: Partial<typeof cards.$inferInsert> = {
            column: group.column,
            position: index,
          }
          // Changing columns moves a card through the workflow and counts as a modification.
          // Reordering vertically is organization only and must not mark an entire column
          // as recently modified.
          if (known.get(cardId) !== group.column) patch.updatedAt = now
          tx.update(cards).set(patch).where(eq(cards.id, cardId)).run()
        })
      }
    })
    board?.kick(id)

    return { ok: true }
  })
}

function parseJsonList(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

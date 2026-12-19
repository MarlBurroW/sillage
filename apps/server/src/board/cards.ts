import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, max } from 'drizzle-orm'
import { cardIssues, cardNotes, cardRefs, cards, conversations, users, writeTransaction, type CardRow, type Db } from '@sillage/db'
import { parseCardReferences, parseIssueReferences, type CardColumn, type CardLinkDto, type CardNoteDto } from '@sillage/protocol'
import type { AppContext } from '../http/context.js'
import { notFound } from '../http/errors.js'
import { assertTopicInProject } from '../topics/topics.js'

/**
 * Card operations shared by the board routes, agent requests and the GitHub sync.
 *
 * They live outside the route file so those callers do not reach into the HTTP layer:
 * numbering, placement and backlinks then follow one set of rules whoever changes a card.
 */

/**
 * Card thread, oldest first.
 *
 * Join the author conversation's title rather than just its ID: notes describe
 * a session's work, and its title identifies that session. Use a left join
 * because notes outlive their conversations.
 */
export function readNotes(ctx: AppContext, cardId: string): CardNoteDto[] {
  const rows = ctx.db
    .select({
      id: cardNotes.id,
      body: cardNotes.body,
      createdAt: cardNotes.createdAt,
      conversationId: cardNotes.conversationId,
      conversationTitle: conversations.title,
      agent: conversations.agent,
      userName: users.displayName,
      externalAuthor: cardNotes.externalAuthor,
      externalUrl: cardNotes.externalUrl,
      publication: cardNotes.publication,
      publicationError: cardNotes.publicationError,
      move: cardNotes.move,
    })
    .from(cardNotes)
    .leftJoin(conversations, eq(conversations.id, cardNotes.conversationId))
    .leftJoin(users, eq(users.id, cardNotes.userId))
    .where(eq(cardNotes.cardId, cardId))
    .orderBy(asc(cardNotes.createdAt))
    .all()

  return rows.map((row) => ({
    id: row.id,
    body: row.body,
    createdAt: row.createdAt,
    externalUrl: row.externalUrl,
    publication: row.publication,
    publicationError: row.publicationError,
    move: row.move ?? null,
    author:
      row.externalAuthor !== null
        ? { kind: 'github' as const, login: row.externalAuthor }
        : row.userName !== null
        ? { kind: 'user' as const, name: row.userName }
        : {
            kind: 'agent' as const,
            agent: row.agent ?? 'claude',
            // Null when the conversation was deleted: keep the note without its link.
            conversationId: row.conversationTitle === null ? null : row.conversationId,
            conversationTitle: row.conversationTitle ?? '',
          },
  }))
}

/**
 * Moves a card from `todo` to `in_progress` when its first session starts.
 *
 * Triggered by the first message, never by detecting an active session: columns
 * are deliberately chosen positions changed only by actions. Cards further
 * along never move backward; restarting a session during review does not undo it.
 */
export function advanceCardOnLaunch(ctx: AppContext, cardId: string): void {
  ctx.db
    .update(cards)
    .set({ column: 'in_progress', updatedAt: Date.now() })
    .where(and(eq(cards.id, cardId), eq(cards.column, 'todo')))
    .run()
}

/** Shared with agents to preserve card references and placement. */
export function updateCard(
  db: Db,
  card: CardRow,
  body: { title?: string; description?: string; column?: CardColumn; topicId?: string | null },
): void {
  const patch: Partial<typeof cards.$inferInsert> = {}
  if (body.title !== undefined) patch.title = body.title
  if (body.topicId !== undefined && body.topicId !== card.topicId) {
    assertTopicInProject(db, body.topicId, card.projectId)
    patch.topicId = body.topicId
  }
  if (body.description !== undefined) patch.description = body.description
  if (body.column !== undefined && body.column !== card.column) {
    patch.column = body.column
    // Changing columns in the detail view appends to the destination column:
    // no gesture specifies another position.
    const [last] = db
      .select({ position: max(cards.position) })
      .from(cards)
      .where(and(eq(cards.projectId, card.projectId), eq(cards.column, body.column)))
      .all()
    patch.position = (last?.position ?? 0) + 1
  }

  if (Object.keys(patch).length > 0) {
    patch.updatedAt = Date.now()
    db.update(cards).set(patch).where(eq(cards.id, card.id)).run()
  }
  if (body.description !== undefined) syncCardReferences(db, card, body.description)
}

/**
 * Creates a card at the end of a column with its backlinks.
 *
 * Shared by board routes and agent requests (`create_card`) so number and position
 * calculations stay consistent rather than diverge across two implementations.
 */
export function createCard(
  db: Db,
  projectId: string,
  userId: string,
  body: { title: string; description: string; column: CardColumn },
): CardRow {
  const row = insertCard(db, projectId, userId, body)
  syncCardReferences(db, row, row.description)
  return row
}

function insertCard(
  db: Db,
  projectId: string,
  userId: string,
  body: { title: string; description: string; column: CardColumn },
): CardRow {
  const now = Date.now()
  // Calculate number and position within the insert transaction; otherwise two
  // simultaneous creations could read the same maximum and violate uniqueness.
  return writeTransaction(db, (tx) => {
    const [highest] = tx
      .select({ number: max(cards.number) })
      .from(cards)
      .where(eq(cards.projectId, projectId))
      .all()
    const [last] = tx
      .select({ position: max(cards.position) })
      .from(cards)
      .where(and(eq(cards.projectId, projectId), eq(cards.column, body.column)))
      .all()

    const created = {
      id: randomUUID(),
      projectId,
      number: (highest?.number ?? 0) + 1,
      title: body.title,
      description: body.description,
      column: body.column,
      // Append to the column: new ideas do not automatically take priority, and
      // inserting first would demote work already sorted.
      position: (last?.position ?? 0) + 1,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
      columnEnteredAt: now,
      doneByMerge: null,
      topicId: null,
    }
    tx.insert(cards).values(created).run()
    return created
  })
}

/**
 * Rewrites a card's backlinks from its description.
 *
 * A `card:12` referencing no card in this project is not an error: preserve its text
 * without producing a link. Rejecting saves for dead references would let a typo
 * block editing, although descriptions are prose before they are structure.
 */
export function syncCardReferences(db: Db, card: CardRow, description: string): void {
  const numbers = parseCardReferences(description)
  // In issue text, `#15` means repository issue 15: descriptions are published and read on
  // GitHub. Resolve it to the card tracking that issue, if any. `card:n` still names a card.
  const issue = db
    .select({ repo: cardIssues.repo })
    .from(cardIssues)
    .where(and(eq(cardIssues.cardId, card.id), eq(cardIssues.detached, false)))
    .get()
  const issues = issue ? parseIssueReferences(description) : []
  const byNumber = numbers.length === 0
    ? []
    : db.select({ id: cards.id }).from(cards).where(and(eq(cards.projectId, card.projectId), inArray(cards.number, numbers))).all()
  const byIssue = !issue || issues.length === 0
    ? []
    : db
        .select({ id: cardIssues.cardId })
        .from(cardIssues)
        .where(and(eq(cardIssues.projectId, card.projectId), eq(cardIssues.repo, issue.repo), inArray(cardIssues.number, issues)))
        .all()
  const targets = [...new Set([...byNumber, ...byIssue].map((row) => row.id))]
    // A card referencing itself conveys nothing useful.
    .filter((id) => id !== card.id)

  writeTransaction(db, (tx) => {
    tx.delete(cardRefs).where(eq(cardRefs.sourceId, card.id)).run()
    if (targets.length > 0) {
      tx.insert(cardRefs)
        .values(targets.map((targetId) => ({ sourceId: card.id, targetId })))
        .run()
    }
  })
}

/** Checks that a card exists in this project before attaching a conversation. */
export function assertCardInProject(ctx: AppContext, cardId: string, projectId: string): void {
  const row = ctx.db
    .select({ id: cards.id })
    .from(cards)
    .where(and(eq(cards.id, cardId), eq(cards.projectId, projectId)))
    .get()
  if (!row) throw notFound('card_not_found', 'Card not found.')
}

/** Conversation card for the chip linking back to the board. */
export function readCardLink(ctx: AppContext, cardId: string | null): CardLinkDto | null {
  if (!cardId) return null
  const row = ctx.db
    .select({ id: cards.id, number: cards.number, title: cards.title, column: cards.column })
    .from(cards)
    .where(eq(cards.id, cardId))
    .get()
  return row ?? null
}

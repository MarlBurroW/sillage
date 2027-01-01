import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, min } from 'drizzle-orm'
import { cards, conversations, topics, writeTransaction, type Db, type TopicRow, type Tx } from '@sillage/db'
import { NO_TOPIC, TOPIC_COLORS, TOPIC_NAME_MAX, normalizeTopicName, topicKey, type TopicDto, type TopicRefDto } from '@sillage/protocol'
import { badRequest, conflict, notFound } from '../errors.js'
import { conversationChange, type ListEvents } from '../events/app-events.js'

/**
 * Topics: a project's named groups of sessions and cards.
 *
 * The interface and agent tools both go through this module, so naming rules (case-insensitive
 * uniqueness, palette rotation) and what deleting one frees cannot drift between them. Each change
 * is announced here too: other members' session lists and boards follow without a reload, whether
 * a person or an agent filed the session.
 */

/** Who creates a topic: a person, or an agent session acting for its account. */
export interface TopicAuthor {
  userId: string | null
  conversationId: string | null
}

export function listTopics(db: Db, projectId: string): TopicDto[] {
  return db
    .select({ topic: topics, conversationTitle: conversations.title })
    .from(topics)
    .leftJoin(conversations, eq(conversations.id, topics.createdByConversationId))
    .where(eq(topics.projectId, projectId))
    .orderBy(asc(topics.position), asc(topics.createdAt))
    .all()
    .map(({ topic, conversationTitle }) => ({
      id: topic.id,
      projectId: topic.projectId,
      name: topic.name,
      color: topic.color,
      position: topic.position,
      createdBy:
        topic.createdByConversationId && conversationTitle !== null
          ? { conversationId: topic.createdByConversationId, title: conversationTitle }
          : null,
      createdAt: topic.createdAt,
    }))
}

// A topic picker needs neither its creator nor the title of that person's conversation.
export function projectTopicRefs(db: Db, projectId: string, limit: number): TopicRefDto[] {
  return db.select({ id: topics.id, name: topics.name, color: topics.color }).from(topics)
    .where(eq(topics.projectId, projectId)).orderBy(asc(topics.position), asc(topics.createdAt)).limit(limit).all()
}

/** Topic references of several rows in one query, keyed by topic id. */
export function topicRefs(db: Db, ids: (string | null)[]): Map<string, TopicRefDto> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  return new Map(
    db
      .select({ id: topics.id, name: topics.name, color: topics.color })
      .from(topics)
      .where(inArray(topics.id, wanted))
      .all()
      .map((row) => [row.id, row]),
  )
}

/** The palette colour used least in the project, so the first topics stay distinguishable. */
function nextColor(db: Db | Tx, projectId: string): string {
  const counts = new Map(TOPIC_COLORS.map((color) => [color, 0]))
  for (const { color } of db.select({ color: topics.color }).from(topics).where(eq(topics.projectId, projectId)).all()) {
    const key = color.toUpperCase()
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  let best = TOPIC_COLORS[0]!
  for (const color of TOPIC_COLORS) if ((counts.get(color) ?? 0) < (counts.get(best) ?? 0)) best = color
  return best
}

export function findTopicByName(db: Db | Tx, projectId: string, name: string): TopicRow | undefined {
  return db.select().from(topics).where(and(eq(topics.projectId, projectId), eq(topics.nameKey, topicKey(name)))).get()
}

export function createTopic(db: Db, events: ListEvents, projectId: string, input: { name: string; color?: string }, author: TopicAuthor): TopicRow {
  const name = normalizeTopicName(input.name)
  if (!name || name.length > TOPIC_NAME_MAX) {
    throw badRequest('topic_name_invalid', 'A topic name has 1 to {max} characters.', { max: TOPIC_NAME_MAX })
  }
  const created = writeTransaction(db, (tx) => {
    if (findTopicByName(tx, projectId, name)) throw conflict('topic_exists', 'A topic named “{name}” already exists.', { name })
    // First among the headings, right under the sessions without a topic: where the eye already is.
    const first = tx.select({ value: min(topics.position) }).from(topics).where(eq(topics.projectId, projectId)).get()?.value
    const row: TopicRow = {
      id: randomUUID(),
      projectId,
      name,
      nameKey: topicKey(name),
      color: input.color?.toUpperCase() ?? nextColor(tx, projectId),
      position: (first ?? 1) - 1,
      createdBy: author.userId,
      createdByConversationId: author.conversationId,
      createdAt: Date.now(),
    }
    tx.insert(topics).values(row).run()
    return row
  })
  events.listsChanged({ reach: 'shared', kinds: ['topics'] })
  return created
}

export function loadTopic(db: Db, topicId: string): TopicRow {
  const topic = db.select().from(topics).where(eq(topics.id, topicId)).get()
  if (!topic) throw notFound('topic_not_found', 'Topic not found.')
  return topic
}

export function updateTopic(db: Db, events: ListEvents, topic: TopicRow, patch: { name?: string; color?: string }): void {
  const next: Partial<TopicRow> = {}
  if (patch.name !== undefined) {
    const name = normalizeTopicName(patch.name)
    const other = findTopicByName(db, topic.projectId, name)
    if (other && other.id !== topic.id) throw conflict('topic_exists', 'A topic named “{name}” already exists.', { name })
    next.name = name
    next.nameKey = topicKey(name)
  }
  if (patch.color !== undefined) next.color = patch.color.toUpperCase()
  if (Object.keys(next).length === 0) return
  db.update(topics).set(next).where(eq(topics.id, topic.id)).run()
  events.listsChanged({ reach: 'shared', kinds: ['topics'] })
}

/** Rewrites the heading order; the list must hold every topic of the project once. */
export function reorderTopics(db: Db, events: ListEvents, projectId: string, ids: string[]): void {
  const known = db.select({ id: topics.id }).from(topics).where(eq(topics.projectId, projectId)).all().map((row) => row.id)
  if (ids.length !== known.length || new Set(ids).size !== ids.length || ids.some((id) => !known.includes(id))) {
    throw badRequest('topic_order_invalid', 'The order must list every topic of the project once.')
  }
  writeTransaction(db, (tx) => {
    ids.forEach((id, position) => tx.update(topics).set({ position }).where(eq(topics.id, id)).run())
  })
  events.listsChanged({ reach: 'shared', kinds: ['topics'] })
}

/** Deleting a topic frees its sessions and cards; it never deletes them. */
export function deleteTopic(db: Db, events: ListEvents, topic: TopicRow): void {
  writeTransaction(db, (tx) => {
    tx.update(conversations).set({ topicId: null }).where(eq(conversations.topicId, topic.id)).run()
    tx.update(cards).set({ topicId: null }).where(eq(cards.topicId, topic.id)).run()
    tx.delete(topics).where(eq(topics.id, topic.id)).run()
  })
  events.listsChanged({ reach: 'shared', kinds: ['topics', 'conversations', 'cards'] })
}

/** Files a conversation under a topic of its own project, or outside every topic. */
export function setConversationTopic(db: Db, events: ListEvents, conversationId: string, topicId: string | null): void {
  const conversation = db.select({ projectId: conversations.projectId, userId: conversations.userId }).from(conversations).where(eq(conversations.id, conversationId)).get()
  if (!conversation) throw notFound('conversation_not_found', 'Conversation not found.')
  if (conversation.projectId === null && topicId !== null) {
    throw badRequest('topic_personal_conversation', 'Personal discussions have no topics.')
  }
  assertTopicInProject(db, topicId, conversation.projectId)
  db.update(conversations).set({ topicId }).where(eq(conversations.id, conversationId)).run()
  events.listsChanged(conversationChange(conversation))
}

/** A topic id given by the interface, checked against the project it is used in. */
export function assertTopicInProject(db: Db, topicId: string | null, projectId: string | null): void {
  if (topicId === null) return
  const topic = db.select({ projectId: topics.projectId }).from(topics).where(eq(topics.id, topicId)).get()
  if (!topic || topic.projectId !== projectId) throw notFound('topic_not_found', 'Topic not found.')
}

/**
 * A topic named by an agent, resolved to an id: `@none` is no topic, a known name matches
 * regardless of case, an unknown one is created. Agents are told to reuse names; creating keeps a
 * mistyped request from failing a whole delegation.
 */
export function resolveAgentTopic(db: Db, events: ListEvents, projectId: string, name: string, author: TopicAuthor): { id: string | null; created: boolean } {
  if (name.trim() === NO_TOPIC) return { id: null, created: false }
  const known = findTopicByName(db, projectId, name)
  if (known) return { id: known.id, created: false }
  return { id: createTopic(db, events, projectId, { name }, author).id, created: true }
}

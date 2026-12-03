import { z } from 'zod'
import { CARD_TAG_COLORS, cardTagKey, normalizeCardTagName } from './cards.js'

/**
 * Topics: named, coloured groups of a project's sessions and cards.
 *
 * A session or card has at most one topic, unlike tags: a topic is a place in the session list,
 * a tag a label. They share the tag palette and naming rules so an agent reuses `Kafka` instead
 * of creating `kafka `.
 */
export const TOPIC_COLORS = CARD_TAG_COLORS
export const TOPIC_NAME_MAX = 60

/** Display form of a topic name: trimmed, inner whitespace collapsed. */
export const normalizeTopicName = normalizeCardTagName
/** Uniqueness key, regardless of case. */
export const topicKey = cardTagKey

/**
 * What an agent writes to keep a new session or card outside every topic: absent means "same as
 * mine" for start_session, so "none" needs a word of its own.
 */
export const NO_TOPIC = '@none'

const topicNameSchema = z.string().transform(normalizeTopicName).pipe(z.string().min(1).max(TOPIC_NAME_MAX))
const topicColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const createTopicBodySchema = z.object({
  name: topicNameSchema,
  color: topicColorSchema.optional(),
})

export const updateTopicBodySchema = z
  .object({
    name: topicNameSchema,
    color: topicColorSchema,
  })
  .partial()

/**
 * Files a session under a topic of its project, or outside every topic with `null`. Separate from
 * the conversation PATCH, which only the session's author may use: in a shared project anyone
 * may file a session, as anyone may reorder the list.
 */
export const setConversationTopicBodySchema = z.object({ topicId: z.string().uuid().nullable() })

/** Heading order, top to bottom: every topic of the project, once. */
export const reorderTopicsBodySchema = z.object({ ids: z.array(z.string().uuid()) })

export interface TopicDto {
  id: string
  projectId: string
  name: string
  color: string
  position: number
  /** Session that created it, for agent-made topics; null when a person did or it was deleted. */
  createdBy: { conversationId: string; title: string } | null
  createdAt: number
}

/** A topic as a session or card carries it: enough to draw its mark. */
export interface TopicRefDto {
  id: string
  name: string
  color: string
}

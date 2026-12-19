import type { ApiTokenRow, ConversationRow, Db } from '@sillage/db'
import { ZodError } from 'zod'
import { DomainError, Refusal } from '../errors.js'
import type { AppEvents } from '../events/app-events.js'
import { resolveAgentTopic, topicRefs } from '../topics/topics.js'

/** Shared by every agent request handler: the refusal the caller reads verbatim, the requester shape and error wording. */

// Each service's refusal (`DecisionRefusal`, `TagRefusal`…) extends it, so the handlers need no translation.
export { Refusal }

/** Requester is a session or an account without sessions. Global MCP local clients (`docs/mcp.md`) supply `user_id` instead of conversations, with empty `id`, no worktree/task ancestry and no session-specific launch chains, provenance notes or decisions. Use `Pick` rather than whole rows so types expose only fields actually read. */
export type Requester = Pick<ConversationRow, 'id' | 'userId' | 'agent' | 'worktreeId' | 'topicId' | 'scheduleId' | 'title'> & { projectId: string; personal?: boolean; apiToken?: ApiTokenRow; fromProject?: string }

export interface StartSessionPayload {
  prompt?: unknown
  title?: unknown
  agent?: unknown
  model?: unknown
  effort?: unknown
  worktree?: unknown
  card?: unknown
  topic?: unknown
}

/**
 * An agent's `topic` parameter: absent keeps `fallback`, `@none` is no topic, a name matches an
 * existing topic regardless of case or creates one. Returns the topic's name too, for the reply.
 */
export function topicParam(
  db: Db,
  events: Pick<AppEvents, 'listsChanged'>,
  projectId: string,
  value: unknown,
  fallback: string | null,
  requester: Pick<Requester, 'id' | 'userId'>,
): { id: string | null; name: string | null; created: boolean } {
  let id = fallback
  let created = false
  if (value !== undefined) {
    if (typeof value !== 'string' || !value.trim()) throw new Refusal('The `topic` parameter is a topic name, or `@none` for no topic.')
    if (value.trim().length > 60) throw new Refusal('Topic name too long (maximum 60 characters).')
    ;({ id, created } = resolveAgentTopic(db, events, projectId, value, { userId: requester.userId, conversationId: requester.id || null }))
  }
  return { id, name: id ? topicRefs(db, [id]).get(id)?.name ?? null : null, created }
}

/**
 * What the agent reads when its request fails. A service error's `{param}` placeholders are filled
 * from its params: they are worded for the interface, which interpolates them, but a model reads
 * the message as is. A refusal has no params and is returned word for word, braces included. A
 * payload that failed a schema is described field by field rather than as the issues' raw JSON.
 */
export function describeError(err: unknown): string {
  if (err instanceof DomainError && err.params) {
    const params = err.params
    return err.message.replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? key))
  }
  if (err instanceof ZodError) return describeZod(err)
  return err instanceof Error ? err.message : String(err)
}

export function describeZod(error: ZodError): string {
  const issues = error.issues.map((issue) => `\`${issue.path.join('.') || 'parameters'}\`: ${issue.message}`)
  return `Invalid parameters — ${issues.join('; ')}`
}

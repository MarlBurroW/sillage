import { eq } from 'drizzle-orm'
import { conversations, type Db } from '@sillage/db'
import { conversationPath, MEMORY_LIMIT_NOTICE } from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'
import type { Notifications } from '../notifications/dispatcher.js'
import type { SessionMemoryEvent } from '../platform/session-scopes.js'
import type { ProcessOrigins } from '../services/origins.js'

const MB = 1024 ** 2

/** English for the journal, the API and older clients; the interface composes its own. */
function text(reason: SessionMemoryEvent['reason'], limitMb: number | null): string {
  if (reason === 'near') return `This session is close to its ${limitMb} MB memory limit.`
  const why = reason === 'session' ? `its commands reached their ${limitMb} MB memory limit`
    : reason === 'total' ? `all the sessions together reached ${limitMb} MB of memory`
      : 'the machine ran out of memory'
  return `The system ended a process of this session: ${why}.`
}

/**
 * Tells the owner of a session that the kernel ended one of its processes for memory, or is about
 * to. The agent only sees a command that stopped with code 137, and its owner nothing at all. A
 * terminal needs no word: its own shell prints “Killed”.
 */
export function sessionMemoryNotices(
  { db, log, origins, notifications }: { db: Db; log: Pick<EventLog, 'append'>; origins: Pick<ProcessOrigins, 'byToken'>; notifications: Pick<Notifications, 'dispatch'> },
): (event: SessionMemoryEvent) => Promise<void> {
  return async ({ origin, reason, limit }) => {
    const conversationId = origins.byToken(origin)?.conversationId
    if (!conversationId) return
    const conversation = db.select({ userId: conversations.userId, projectId: conversations.projectId, title: conversations.title })
      .from(conversations).where(eq(conversations.id, conversationId)).get()
    if (!conversation) return
    const limitMb = limit === null ? null : Math.round(limit / MB)
    // What happened to the work stays in the thread; a warning that may come to nothing does not.
    if (reason !== 'near') {
      log.append(conversationId, { type: 'agent.notice', code: MEMORY_LIMIT_NOTICE, message: text(reason, limitMb), level: 'warning', details: { reason, limitMb } })
    }
    await notifications.dispatch(conversation.userId, {
      kind: 'sessionMemory',
      // Whoever has the thread open reads it there; a warning is nowhere else, so it reaches them too.
      ...(reason === 'near' ? {} : { conversationId }),
      source: { type: 'conversation', id: conversationId },
      projectId: conversation.projectId,
      push: {
        kind: 'sessionMemory',
        title: conversation.title,
        body: text(reason, limitMb),
        url: conversationPath({ projectId: conversation.projectId, id: conversationId }),
        // One row per session: the end of a process replaces the warning before it.
        tag: `session-memory:${conversationId}`,
        memoryReason: reason,
        ...(limitMb === null ? {} : { limitMb }),
      },
      toast: { kind: 'sessionMemory', conversationId, projectId: conversation.projectId, conversationTitle: conversation.title, reason, limitMb },
    })
  }
}

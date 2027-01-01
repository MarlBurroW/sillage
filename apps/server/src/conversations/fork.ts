import { randomUUID } from 'node:crypto'
import { and, eq, isNotNull, isNull, min } from 'drizzle-orm'
import {
  conversationHandoffs,
  conversationProjectMoves,
  conversations,
  type ConversationRow,
  type Db,
} from '@sillage/db'
import { staticCapabilities } from '@sillage/protocol'
import { addedAgents } from '../acp-agents/identities.js'
import { ForkError } from '../agents/registry.js'
import { conversationChange, type ListEvents } from '../events/app-events.js'
import type { EventLog } from '../events/event-log.js'
import { badRequest } from '../errors.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { readUserSettings } from '../settings/user-settings.js'
import { buildHandoff, clampHandoffTokens, HandoffError, readHandoffItems } from './handoff.js'

/**
 * Forks a conversation at a point in its history. Source read access suffices: forking shared
 * conversations is a read, and forks belong to their creator. The caller loads `source` through
 * that check. Order matters: fork the native session first, where most failures come from, so
 * they leave nothing in the database; a copy that fails or is stopped removes what it wrote.
 *
 * Returns the new row as stored: it is inserted with empty counters, and the journal copy (plus
 * the portable notice) sets them, with the excerpt, from the retained prefix.
 */
export async function forkConversation(
  { db, log, sessions, events }: { db: Db; log: EventLog; sessions: Pick<SessionManager, 'forkSession' | 'inheritCheckpoints'>; events: ListEvents },
  source: ConversationRow,
  userId: string,
  options: { throughSeq: number; title?: string },
  target?: { id: string; check: () => void },
): Promise<ConversationRow> {
  const id = source.id
  const { throughSeq, title } = options

  if (throughSeq > source.lastSeq) {
    throw badRequest('fork_point_unknown', 'This cut point is beyond the end of the thread.')
  }

  let portable: ReturnType<typeof buildHandoff> | null = null
  let agentSessionId: string | null
  const handoff = db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, id)).get()
  const moves = db.select().from(conversationProjectMoves).where(and(eq(conversationProjectMoves.conversationId, id), isNotNull(conversationProjectMoves.throughSeq))).all()
  try {
    // A moved session has several native histories. Its normalized journal alone covers every cut point.
    portable = !staticCapabilities(source.agent).nativeFork || moves.length > 0
      ? buildHandoff(readHandoffItems(log, id, throughSeq), { id, title: source.title, agent: source.agent }, source.agent, clampHandoffTokens(undefined), addedAgents(db), handoff?.fromConversationId === id && moves.length > 0 ? undefined : handoff)
      : null
    agentSessionId = portable ? null : await sessions.forkSession(id, throughSeq)
  } catch (err) {
    if (err instanceof ForkError) throw badRequest('fork_failed', err.message)
    if (err instanceof HandoffError) throw badRequest(err.code, err.message)
    throw err
  }

  target?.check()
  const now = Date.now()
  const row: ConversationRow = {
    ...source,
    id: target?.id ?? randomUUID(),
    userId,
    ...(source.agent === 'antigravity' && source.userId !== userId ? { config: JSON.stringify(readUserSettings(db, userId).agentDefaults.antigravity) } : {}),
    title: title ?? `${source.title} (branche)`,
    titleSetByUser: title !== undefined,
    titleSetByAgent: false,
    agentSessionId,
    instructionsSent: null,
    forkedFromId: source.id,
    // People open forks through the interface: inheriting source origin markers
    // would incorrectly attribute them to an unrelated token.
    createdByTokenId: null,
    originLabel: null,
    originTransport: null,
    scheduleId: null,
    benchmarkId: null,
    welcome: false,
    status: 'idle',
    // The source's live work is not the fork's: counted here, it would show the fork busy.
    backgroundCount: 0,
    loopCount: 0,
    // The journal copy sets these from the copied prefix.
    lastSeq: 0,
    lastNotableSeq: 0,
    lastExcerpt: null,
    lastExcerptRole: null,
    pinned: false,
    // First in its list, as a new conversation is: set by `reveal`, which reads the list once the
    // copy is done.
    position: 0,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  }
  // The row, its moves and its handoff appear in the transaction that ends the journal copy, never
  // before: a fork row without its whole journal shows a truncated thread while the agent
  // remembers the whole history (invariant I2). The copy before it runs in slices, so the
  // daemon keeps answering during a long one.
  await log.copyThrough(id, row.id, throughSeq, {
    reveal: (tx) => {
      // A linked machine may have lost access while the copy was yielding.
      target?.check()
      // Read here rather than before the copy: the list may have gained a conversation meanwhile.
      const [lowest] = tx
        .select({ min: min(conversations.position) })
        .from(conversations)
        .where(source.projectId ? eq(conversations.projectId, source.projectId) : and(isNull(conversations.projectId), eq(conversations.userId, userId)))
        .all()
      tx.insert(conversations).values({ ...row, position: (lowest?.min ?? 0) - 1 }).run()

      for (const move of moves) tx.insert(conversationProjectMoves).values({
        ...move, id: randomUUID(), conversationId: row.id, throughSeq: Math.min(move.throughSeq!, throughSeq),
      }).run()

      // Forks of continuations remain continuations: context arrives through the system
      // prompt on every start and would be lost without a dedicated row.
      if (portable) {
        tx.insert(conversationHandoffs).values({ conversationId: row.id, fromConversationId: id, throughSeq, budgetTokens: portable.budgetTokens, text: portable.text, createdAt: now }).run()
      } else if (handoff) {
        tx.insert(conversationHandoffs).values({ ...handoff, conversationId: row.id }).run()
      }
    },
  })
  // Copied turn markers must reference the same snapshots.
  await sessions.inheritCheckpoints(id, row.id)
  // After the commit: `append` opens its own transaction and broadcasts once it commits.
  if (portable) {
    log.append(row.id, { type: 'agent.notice', code: moves.length ? 'project_move_fork' : 'portable_fork', level: 'info', message: 'This fork receives the retained conversation as portable context.', details: { throughSeq, budgetTokens: portable.budgetTokens } })
  }

  // Read back: the copy and the notice set the counters, the excerpt and the dates in the database.
  const stored = db.select().from(conversations).where(eq(conversations.id, row.id)).get()!
  events.listsChanged(conversationChange(stored))
  return stored
}

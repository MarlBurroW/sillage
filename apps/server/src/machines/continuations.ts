import { conversations, type ConversationRow, type Db } from '@sillage/db'
import type { MachineAction, MachineReply } from '@sillage/protocol'
import { eq } from 'drizzle-orm'
import { draftConversationId } from '../conversations/create.js'
import { forkConversation } from '../conversations/fork.js'
import { handoffConversation } from '../conversations/handoff-conversation.js'
import { readStoredConfig } from '../conversations/stored-config.js'
import { DomainError } from '../errors.js'
import { mergeSelection, refused, revision, validateSelection, type Target } from './composer.js'
import type { Runtime } from './operations.js'

type Continuation = Extract<MachineAction, { action: 'fork' | 'handoff' }>
type Result = MachineReply<'fork'>['result']
const copying = new Set<string>()
class SourceChanged extends Error {}

/** A transfer starts an empty composer on this same host. Neither the native
 * transcript nor the handoff instructions need to cross the machine link. */
export async function continueOnMachine(db: Db, runtime: Runtime, userId: string, action: Continuation,
  load: (id: string) => ConversationRow, destination: (request: Extract<Continuation, { action: 'handoff' }>) => Target,
): Promise<Result> {
  const { sessions, log, events, registry } = runtime
  const source = load(action.source)
  // A watch refresh can change the cursor and settings revision before a lost
  // acknowledgement is retried. They guard creation, not the identity of the copy.
  const choice = action.action === 'fork'
    ? [action.position, action.seq]
    : [action.agent, action.budgetTokens, action.changes]
  const id = draftConversationId(userId, source.projectId,
    JSON.stringify([action.action, source.id, action.requestId, choice]))
  if (copying.has(id)) return { kind: 'error', code: 'busy' }
  if (db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, id)).get()) {
    load(id)
    return { kind: 'created', id }
  }
  const check = () => {
    const current = load(source.id)
    if (source.agentSessionId !== current.agentSessionId || source.config !== current.config ||
        source.agent !== current.agent || source.workspaceId !== current.workspaceId ||
        source.worktreeId !== current.worktreeId || source.topicId !== current.topicId ||
        source.cardId !== current.cardId || source.title !== current.title ||
        (action.action === 'handoff' && current.lastSeq !== action.cursor)) throw new SourceChanged()
  }
  copying.add(id)
  try {
    if (action.action === 'fork') {
      if (revision(readStoredConfig('conversation', source.config)) !== action.revision ||
          !log.thread.linkedForkPoint(source.id, action.position, action.seq)) throw new SourceChanged()
      sessions.assertCliEnabled(source.agent)
      await forkConversation({ db, log, sessions, events }, source, userId,
        { throughSeq: action.seq - 1 }, { id, check })
    } else {
      if (source.agent === action.agent) throw refused()
      check()
      const target = destination(action)
      const config = mergeSelection(db, runtime, target, action)
      const validate = () => {
        check()
        const fresh = mergeSelection(db, runtime, destination(action), action)
        if (JSON.stringify(fresh) !== JSON.stringify(config)) throw refused()
      }
      await validateSelection(runtime, target, config)
      validate()
      await handoffConversation({ db, log, sessions, events, registry }, source, userId,
        { agent: action.agent, budgetTokens: action.budgetTokens, config }, { id, check: validate })
    }
    return { kind: 'created', id }
  } catch (error) {
    if (error instanceof SourceChanged) return { kind: 'error', code: 'changed' }
    if (error instanceof DomainError) {
      const { code } = error
      if (code === 'handoff_empty' || code === 'handoff_too_large' || code === 'no_agent_session' || code === 'fork_failed') {
        return { kind: 'error', code }
      }
    }
    throw error
  } finally {
    copying.delete(id)
  }
}

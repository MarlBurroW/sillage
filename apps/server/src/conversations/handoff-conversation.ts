import { conversationHandoffs, type ConversationRow, type Db } from '@sillage/db'
import type { AgentConfig, AgentKind } from '@sillage/protocol'
import { eq } from 'drizzle-orm'
import { addedAgents } from '../acp-agents/identities.js'
import type { Services } from '../composition.js'
import { badRequest } from '../errors.js'
import { createConversation } from './create.js'
import { buildHandoff, clampHandoffTokens, HandoffError, readHandoffItems } from './handoff.js'

/** Prepare a continuation on the source machine. Only the next message will
 * start the target CLI with this selection in its instructions. */
export async function handoffConversation(
  { db, log, sessions, events, registry }: Pick<Services, 'log' | 'sessions' | 'events' | 'registry'> & { db: Db },
  source: ConversationRow,
  userId: string,
  body: { config: AgentConfig; agent: AgentKind; budgetTokens?: number; title?: string },
  target?: { id: string; check: () => void },
) {
  const { id } = source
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
      addedAgents(db),
      db.select().from(conversationHandoffs).where(eq(conversationHandoffs.conversationId, id)).get(),
    )
  } catch (err) {
    if (err instanceof HandoffError) throw badRequest(err.code, err.message)
    throw err
  }

  const config = await registry.adapter(body.agent).resolveDefaults(body.config)
  target?.check()
  return createConversation({ db, sessions, events }, {
    id: target?.id,
    projectId: source.projectId,
    workspaceId: source.workspaceId,
    userId,
    agent: body.agent,
    config,
    // Continue the same work in its original tree.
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
}

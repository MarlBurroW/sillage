import { eq } from 'drizzle-orm'
import { conversations, type ApiTokenRow, type ConversationRow, type Db } from '@sillage/db'
import { parseAgentConfig, sillageToolOf } from '@sillage/protocol'
import { READ_ONLY_SILLAGE_TOOLS } from '../agents/agent-tools.js'
import type { RunnerContext } from '../agents/types.js'
import { assertTokenReadable, findApiToken, operationScopes, tokenActive } from '../auth/api-tokens.js'
import { readStoredConfig } from '../conversations/stored-config.js'
import { forbidden } from '../http/errors.js'
import { allowsProject } from '../http/v1/access.js'
import { assertTokenExecution } from '../http/v1/execution-policy.js'
import { findReadableProject } from '../projects/access.js'

/** Recheck the creator's current grant, including revocation and changes made during a turn. */
function autonomous(db: Db, session: ConversationRow): boolean {
  if (!session.createdByTokenId) return false
  const token = findApiToken(db, session.createdByTokenId, session.userId)
  if (!token || !tokenActive(token)) return false
  try {
    if (!operationScopes(token).includes('tasks:autonomous')) return false
    assertTokenReadable(token)
    const current = db.select({ project: conversations.projectId, config: conversations.config })
      .from(conversations).where(eq(conversations.id, session.id)).get()
    if (!current?.project || !allowsProject(token, current.project)
      || !findReadableProject(db, current.project, session.userId, { archived: 'exclude' })) return false
    assertTokenExecution(token, parseAgentConfig(current.config))
    return true
  } catch {
    // Unknown permissions, unreadable settings or a CLI/model no longer allowed.
    return false
  }
}

/** A second key must not gain the creator's automatic approvals by sending a prompt,
 * even if the CLI itself is still configured to ask. Reading and interrupting stay possible. */
export function assertSessionExecution(db: Db, token: ApiTokenRow, session: ConversationRow): void {
  assertTokenExecution(token, readStoredConfig('conversation', session.config))
  if (session.createdByTokenId && session.createdByTokenId !== token.id
    && !operationScopes(token).includes('tasks:autonomous') && autonomous(db, session)) {
    throw forbidden('config_requires_autonomous', 'This session approves extra tool permissions automatically. Controlling it requires the tasks:autonomous scope.')
  }
}

/** External launches never wait for a tool decision. A local stdio client has no grant. */
export function externalPermission(db: Db, session: ConversationRow): RunnerContext['autoPermission'] {
  if (!session.createdByTokenId && !session.originLabel) return undefined
  return (toolName) => {
    const name = sillageToolOf(toolName)
    const allowed = (name !== null && READ_ONLY_SILLAGE_TOOLS.has(name)) || autonomous(db, session)
    return { decision: allowed ? 'allowed' : 'denied', scope: 'once', decidedBy: 'external' }
  }
}

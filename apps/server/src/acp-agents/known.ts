import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { acpAgents, type Db } from '@sillage/db'
import { isAcpAgent } from '@sillage/protocol'
import { AgentStartError } from '../agents/start-error.js'

/** Validation only checks the form of an added agent's key: this server may have no such agent. */
export const agentNotFound = (key: string) => new AgentStartError('agent_not_found', key)

/**
 * For settings, which name agents without starting them: refuses an added agent this server never
 * had. A removed one keeps its row and passes, since its sessions say themselves that it is gone.
 *
 * `stored` holds what the setting already names. Forms send it back whole, and a database restored
 * without the agent's row must not block changing the rest.
 */
export function assertKnownAgents(db: Db, named: readonly string[], stored: readonly string[] = []): void {
  const added = named.filter((agent) => isAcpAgent(agent) && !stored.includes(agent))
  if (added.length === 0) return
  const known = new Set<string>(db.select({ key: acpAgents.key }).from(acpAgents).all().map((row) => row.key))
  const unknown = added.find((agent) => !known.has(agent))
  if (unknown) throw agentNotFound(unknown)
}

/** Added agents that can start, by name, as the agent tools list them. `slug` is what people type of a key. */
export function offeredAgents(db: Db) {
  return db.select({ key: acpAgents.key, name: acpAgents.name }).from(acpAgents)
    .where(and(eq(acpAgents.enabled, true), isNull(acpAgents.removedAt)))
    .orderBy(sql`${acpAgents.name} COLLATE NOCASE`, asc(acpAgents.key)).all()
    .map((agent) => ({ ...agent, slug: agent.key.slice('acp-'.length) }))
}

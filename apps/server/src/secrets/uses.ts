import { acpAgents, mcpServers, type Db } from '@sillage/db'
import { referencedSecrets } from '@sillage/protocol'
import { secretsUsedBy } from '../agents/mcp-registry.js'

/**
 * Names of the MCP servers and added agents that refer to each secret.
 *
 * Computed on read: both lists are small, and a denormalized index would fall out of sync as soon
 * as one of them was modified.
 */
export function secretUses(db: Db): Map<string, string[]> {
  const uses = new Map<string, string[]>()
  const add = (user: string, names: string[]) => {
    for (const name of names) uses.set(name, [...(uses.get(name) ?? []), user])
  }
  for (const row of db.select().from(mcpServers).all()) add(row.name, secretsUsedBy(row))
  // From the stored text, which names them even when this version cannot read the rest.
  for (const { name, launch } of db.select({ name: acpAgents.name, launch: acpAgents.launch }).from(acpAgents).all()) add(name, referencedSecrets(launch))
  return uses
}

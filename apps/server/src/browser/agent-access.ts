import { eq } from 'drizzle-orm'
import { conversations, type Db } from '@sillage/db'
import type { BrowserToolsReason } from '@sillage/protocol'
import { agentToolsFor } from '../agents/agent-tools.js'
import { declaredMcpOnly } from '../agents/mcp-builtin.js'
import type { Config } from '../config.js'
import { readStoredConfig } from '../conversations/stored-config.js'
import type { BrowserManager } from './manager.js'
import { subsystemLogger } from '../logging/logger.js'

/**
 * Whether a session's agent can reach the browser its panel shows (card #234). The conditions
 * mirror those under which `runner-context.ts` hands the `sillage-browser` server to a CLI; the
 * panel, the agent's notes and the profile tools all read them here, so none of them claims tools
 * the agent does not have.
 */

export type BrowserToolsAvailability = { available: true } | { available: false; reason: BrowserToolsReason; error: string | null }

/** What a session launching now would get, and why not. */
export function browserToolsAvailability(
  db: Db,
  config: Config,
  browsers: BrowserManager,
  conversation: { projectId: string | null; config: string },
): BrowserToolsAvailability {
  if (!agentToolsFor(db, config, conversation.projectId).browser) return { available: false, reason: 'family_off', error: null }
  const agentConfig = readStoredConfig('conversation', conversation.config)
  if (declaredMcpOnly(agentConfig)) return { available: false, reason: 'strict_mcp', error: null }
  return browsers.toolsAvailability()
}

/**
 * Hands the tools to running sessions that started without them, once they can have them: Claude
 * adds the server live, other CLIs restart at the end of their turn (`LiveConfig.reload`).
 */
export function handToolsToWarmSessions(
  db: Db,
  config: Config,
  browsers: BrowserManager,
  sessions: { warmConversationIds(): string[]; reloadConfig(conversationId: string): Promise<void> },
): void {
  for (const conversationId of sessions.warmConversationIds()) {
    if (browsers.agentToolsGiven(conversationId) !== false) continue
    const row = db.select({ projectId: conversations.projectId, config: conversations.config }).from(conversations).where(eq(conversations.id, conversationId)).get()
    if (!row || !browserToolsAvailability(db, config, browsers, row).available) continue
    sessions.reloadConfig(conversationId).catch((err: unknown) => {
      subsystemLogger('browser', { conversationId }).warn({ err }, 'browser tools not handed over')
    })
  }
}

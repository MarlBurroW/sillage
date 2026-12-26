import { eq } from 'drizzle-orm'
import { reviewGuides, type Db } from '@sillage/db'
import { sillageToolOf, type BuiltinAgentConfig } from '@sillage/protocol'
import type { PermissionDecision } from '../agents/types.js'
import { welcomeConfig } from '../welcome/policy.js'

/** The reading session's own tools, the only ones its `sillage` server lists. */
export const REVIEW_TOOLS = ['read_review_change', 'publish_review_guide']

/**
 * A reader that cannot write, whatever the account's defaults allow: every CLI is set to ask
 * before acting, and the decision below answers no in the person's place. Reading files never
 * asks. Personal servers and skills would only widen what it has to consider.
 */
export function reviewConfig(config: BuiltinAgentConfig): BuiltinAgentConfig {
  return { ...welcomeConfig(config), mcpServers: [], additionalDirectories: [], sillageMcp: true, skillLibrary: false, ...('strictMcp' in config ? { strictMcp: false } : {}) } as BuiltinAgentConfig
}

export function reviewToolDecision(toolName: string): PermissionDecision {
  return { decision: REVIEW_TOOLS.includes(sillageToolOf(toolName) ?? '') ? 'allowed' : 'denied', scope: 'once', decidedBy: 'review' }
}

/** Whether this session was started to write a guided review. */
export function isReviewWriter(db: Db, conversationId: string): boolean {
  return db.select({ id: reviewGuides.id }).from(reviewGuides).where(eq(reviewGuides.writerId, conversationId)).get() !== undefined
}

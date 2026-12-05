import { and, eq, inArray, lte, sql } from 'drizzle-orm'
import { turnUsage, type Db } from '@sillage/db'
import type { PriceCatalog } from './catalog.js'
import { costOf, type TokenCounts } from './prices.js'
import type { UsageSummary } from '../conversations/metrics.js'

/**
 * Tokens a conversation consumed and what they would cost at today's public API prices, read from
 * its recorded turns like the consumption dashboard, so both always agree. Null when no turn was
 * recorded. The cost is null as soon as one model has no public price: a partial sum would read
 * as the whole.
 */
export function conversationUsage(db: Db, prices: PriceCatalog, conversationId: string, until: number | null = null): { costUsd: number | null; tokens: TokenCounts } | null {
  const turns = db
    .select({
      model: turnUsage.model,
      inputTokens: sql<number>`sum(${turnUsage.inputTokens})`,
      outputTokens: sql<number>`sum(${turnUsage.outputTokens})`,
      cacheReadTokens: sql<number>`sum(${turnUsage.cacheReadTokens})`,
      cacheWriteTokens: sql<number>`sum(${turnUsage.cacheWriteTokens})`,
      cacheWrite1hTokens: sql<number>`sum(${turnUsage.cacheWrite1hTokens})`,
    })
    .from(turnUsage)
    .where(and(eq(turnUsage.conversationId, conversationId), until === null ? undefined : lte(turnUsage.ts, until)))
    .groupBy(turnUsage.model)
    .all()
  if (!turns.length) return null
  const tokens: TokenCounts = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 }
  let costUsd: number | null = 0
  for (const turn of turns) {
    for (const key of Object.keys(tokens) as (keyof TokenCounts)[]) tokens[key] += turn[key]
    const price = prices.priceOf(turn.model)
    costUsd = price && costUsd !== null ? costUsd + costOf(price, turn) : null
  }
  return { costUsd, tokens }
}

/** Rows of a list priced per chunk: few enough bound parameters for any SQLite build. */
const LIST_CHUNK = 500

/**
 * `conversationUsage` for every conversation a list shows, in one grouped read per chunk, reduced
 * to the cost and the total of tokens processed. Conversations without recorded turns are absent.
 */
export function conversationsUsage(db: Db, prices: PriceCatalog, conversationIds: string[]): Map<string, UsageSummary> {
  const totals = new Map<string, { costUsd: number | null; tokens: number }>()
  for (let start = 0; start < conversationIds.length; start += LIST_CHUNK) {
    const rows = db
      .select({
        conversationId: turnUsage.conversationId,
        model: turnUsage.model,
        inputTokens: sql<number>`sum(${turnUsage.inputTokens})`,
        outputTokens: sql<number>`sum(${turnUsage.outputTokens})`,
        cacheReadTokens: sql<number>`sum(${turnUsage.cacheReadTokens})`,
        cacheWriteTokens: sql<number>`sum(${turnUsage.cacheWriteTokens})`,
        cacheWrite1hTokens: sql<number>`sum(${turnUsage.cacheWrite1hTokens})`,
      })
      .from(turnUsage)
      .where(inArray(turnUsage.conversationId, conversationIds.slice(start, start + LIST_CHUNK)))
      .groupBy(turnUsage.conversationId, turnUsage.model)
      .all()
    for (const row of rows) {
      const total = totals.get(row.conversationId) ?? { costUsd: 0, tokens: 0 }
      const price = prices.priceOf(row.model)
      total.costUsd = price && total.costUsd !== null ? total.costUsd + costOf(price, row) : null
      total.tokens += tokenTotal(row)
      totals.set(row.conversationId, total)
    }
  }
  return totals
}

/** One conversation's usage as rows show it, for status pushes. */
export function usageSummary(db: Db, prices: PriceCatalog, conversationId: string): UsageSummary | null {
  const usage = conversationUsage(db, prices, conversationId)
  return usage ? { costUsd: usage.costUsd, tokens: tokenTotal(usage.tokens) } : null
}

function tokenTotal(tokens: TokenCounts): number {
  return tokens.inputTokens + tokens.outputTokens + tokens.cacheReadTokens + tokens.cacheWriteTokens + tokens.cacheWrite1hTokens
}

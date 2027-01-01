import type { ConversationRow } from '@sillage/db'
import type { ConversationMetrics } from '@sillage/protocol'

/** Usage columns selected separately so status broadcasting avoids reading entire rows several times per turn. */
export type MetricColumns = Pick<
  ConversationRow,
  'turnCount' | 'journalBytes' | 'contextUsedTokens' | 'contextMaxTokens' | 'contextCompactTokens' | 'model' | 'statusChangedAt' | 'lastExcerpt' | 'lastExcerptRole'
>

/** A conversation's recorded turns priced on read (`conversationUsage`), reduced to what rows show. */
export interface UsageSummary {
  costUsd: number | null
  tokens: number
}

/** Formats usage for clients, the sole place where two context columns become their pair again. Never substitute defaults for unknown maxima: without them there is no ratio to display. */
export function sessionMetrics(
  row: Pick<MetricColumns, 'turnCount' | 'contextUsedTokens' | 'contextMaxTokens' | 'contextCompactTokens' | 'model'>,
  usage: UsageSummary | null = null,
) {
  return {
    turnCount: row.turnCount,
    context:
      row.contextUsedTokens === null || row.contextMaxTokens === null
        ? null
        : {
            usedTokens: row.contextUsedTokens,
            maxTokens: row.contextMaxTokens,
            ...(row.contextCompactTokens === null ? {} : { autoCompactTokens: row.contextCompactTokens }),
          },
    model: row.model,
    costUsd: usage?.costUsd ?? null,
    tokens: usage ? usage.tokens : null,
  }
}

/** Excerpts and journal size are local list fields, never needed on a linked wall. */
export function conversationMetrics(row: MetricColumns, usage: UsageSummary | null = null): ConversationMetrics {
  return {
    ...sessionMetrics(row, usage),
    journalBytes: row.journalBytes,
    statusChangedAt: row.statusChangedAt,
    lastMessage: row.lastExcerpt !== null && row.lastExcerptRole !== null ? { role: row.lastExcerptRole, text: row.lastExcerpt } : null,
  }
}

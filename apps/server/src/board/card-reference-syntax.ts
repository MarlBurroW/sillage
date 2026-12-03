import { and, eq, like } from 'drizzle-orm'
import { appSettings, cardIssues, cards, writeTransaction, type Db } from '@sillage/db'
import { cardReference, issueReferenceRanges } from '@sillage/protocol'

const MARKER = 'card_reference_syntax'

/** Code spans and fences: the old renderer never linked a `#12` written there. */
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g

/**
 * One-time rewrite of card descriptions from `#12` to `card:12`, when cards stopped being cited
 * as `#n`. Without it, every existing cross-reference would lose its link and its backlink at
 * the next save. Only numbers that name a card of the same project are rewritten, as only those
 * rendered as links; the rest (issue numbers of other repositories) stays as written. Cards that
 * track a GitHub issue keep `#n`, which there means an issue, read on GitHub. Messages are not
 * rewritten: conversation history is a record of what was said.
 */
export function migrateCardReferenceSyntax(db: Db): number {
  if (db.select().from(appSettings).where(eq(appSettings.key, MARKER)).get()) return 0

  const rows = db
    .select({ id: cards.id, projectId: cards.projectId, description: cards.description, tracked: cardIssues.cardId })
    .from(cards)
    .leftJoin(cardIssues, and(eq(cardIssues.cardId, cards.id), eq(cardIssues.detached, false)))
    .where(like(cards.description, '%#%'))
    .all()
  const numbers = new Map<string, Set<number>>()
  const known = (projectId: string): Set<number> => {
    let set = numbers.get(projectId)
    if (!set) {
      set = new Set(db.select({ number: cards.number }).from(cards).where(eq(cards.projectId, projectId)).all().map((row) => row.number))
      numbers.set(projectId, set)
    }
    return set
  }

  let rewritten = 0
  writeTransaction(db, (tx) => {
    for (const row of rows) {
      if (row.tracked) continue
      const next = rewrite(row.description, known(row.projectId))
      if (next === row.description) continue
      // updatedAt is left alone: the card did not change for its readers.
      tx.update(cards).set({ description: next }).where(eq(cards.id, row.id)).run()
      rewritten += 1
    }
    tx.insert(appSettings).values({ key: MARKER, value: '1', updatedAt: Date.now() }).run()
  })
  return rewritten
}

/** `#n` → `card:n` for known card numbers outside code. Exported for tests. */
export function rewrite(text: string, known: Set<number>): string {
  const code = [...text.matchAll(CODE)].map((match) => [match.index, match.index + match[0].length] as const)
  let out = ''
  let at = 0
  for (const range of issueReferenceRanges(text)) {
    if (!known.has(range.number)) continue
    if (code.some(([start, end]) => range.start >= start && range.start < end)) continue
    out += text.slice(at, range.start) + cardReference(range.number)
    at = range.end
  }
  return out + text.slice(at)
}

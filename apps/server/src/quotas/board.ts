import { eq } from 'drizzle-orm'
import { conversations, type Db } from '@sillage/db'
import { type AgentKind, type AgentUsage, type JournalEntry, type QuotaSource, type UsageWindow } from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'

/** What the board knows of one account. */
export interface QuotaReading {
  usage: AgentUsage | null
  source: QuotaSource | null
  updatedAt: number | null
  readAt: number | null
  failedAt: number | null
}

interface Known extends QuotaReading {
  /** When each window was last told: a read served from cache must not undo a fresher session figure. */
  seen: Map<string, number>
}

const keyOf = (agent: AgentKind, account: string | null) => `${agent}\u0000${account ?? ''}`

/**
 * Last known quota of each subscription account, whoever told it: a usage read, or a session
 * drawing on the account, whose CLI reports the window it uses with each turn.
 *
 * Kept in memory. After a restart the figures come back with the next read or the next turn;
 * keeping them across would mean a table for what turns over every few minutes anyway.
 */
export class QuotaBoard {
  private readonly known = new Map<string, Known>()
  private unsubscribe: (() => void) | null = null

  constructor(
    private readonly db: Db,
    private readonly log: Pick<EventLog, 'subscribeAll'>,
  ) {}

  start(): void {
    this.unsubscribe ??= this.log.subscribeAll((entry) => this.observe(entry))
  }

  stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  reading(agent: AgentKind, account: string | null): QuotaReading {
    const known = this.known.get(keyOf(agent, account))
    return { usage: known?.usage ?? null, source: known?.source ?? null, updatedAt: known?.updatedAt ?? null, readAt: known?.readAt ?? null, failedAt: known?.failedAt ?? null }
  }

  /** A read gives the account's whole picture, except windows a session told about since. */
  recordRead(agent: AgentKind, account: string | null, usage: AgentUsage): void {
    const known = this.entry(agent, account)
    const at = usage.fetchedAt
    const previous = new Map((known.usage?.windows ?? []).map((window) => [window.id, window]))
    const fresher = (id: string) => previous.has(id) && (known.seen.get(id) ?? 0) > at
    const windows: UsageWindow[] = usage.windows.map((window) => {
      if (!fresher(window.id)) {
        known.seen.set(window.id, at)
        return window
      }
      const live = previous.get(window.id)!
      return { ...window, utilization: live.utilization, resetsAt: live.resetsAt }
    })
    // A window only sessions have told about yet (Claude names some before a read lists them).
    for (const [id, window] of previous) {
      if (fresher(id) && !windows.some((entry) => entry.id === id)) windows.push(window)
    }
    known.usage = { ...usage, windows }
    known.readAt = Math.max(known.readAt ?? 0, at)
    if ((known.updatedAt ?? 0) <= at) {
      known.updatedAt = at
      known.source = 'read'
    }
    known.failedAt = null
  }

  recordFailure(agent: AgentKind, account: string | null, at = Date.now()): void {
    this.entry(agent, account).failedAt = at
  }

  /** Synchronous like the other journal watchers: one indexed row read per quota figure. */
  observe(entry: JournalEntry): void {
    const { event } = entry
    if (event.type !== 'usage.updated' || !event.rateLimit) return
    const limit = event.rateLimit
    // Overage is billed money, not a window that fills up.
    if (limit.utilization === null || limit.type === 'overage') return
    const subject = this.subjectOf(entry.conversationId)
    if (!subject) return
    const known = this.entry(subject.agent, subject.account)
    const id = limit.window ?? limit.type
    if ((known.seen.get(id) ?? 0) > entry.ts) return
    known.seen.set(id, entry.ts)
    const usage: AgentUsage = known.usage ?? { agent: subject.agent, plan: null, limitsAvailable: true, windows: [], credits: null, fetchedAt: entry.ts }
    const fresh = { utilization: limit.utilization, resetsAt: limit.resetsAt }
    const windows = usage.windows.some((window) => window.id === id)
      ? usage.windows.map((window) => (window.id === id ? { ...window, ...fresh } : window))
      : [...usage.windows, { id, label: limit.type, ...fresh }]
    // A session drawing on a quota proves the account has one, whatever an older read said.
    known.usage = { ...usage, limitsAvailable: true, windows }
    if ((known.updatedAt ?? 0) <= entry.ts) {
      known.updatedAt = entry.ts
      known.source = 'session'
    }
  }

  /** The account a conversation draws on now: it may change between turns. */
  private subjectOf(conversationId: string): { agent: AgentKind; account: string | null } | null {
    const row = this.db.select({ agent: conversations.agent, config: conversations.config })
      .from(conversations).where(eq(conversations.id, conversationId)).get()
    if (!row) return null
    // Only the account is wanted: every CLI stores it at the top, and a full parse per figure would
    // cost more than the read itself. The type check stands in for the schema's default (null).
    try {
      // eslint-disable-next-line no-restricted-syntax -- one field, checked below, on the journal's hot path
      const { account } = JSON.parse(row.config) as { account?: unknown }
      return { agent: row.agent, account: typeof account === 'string' ? account : null }
    } catch {
      return { agent: row.agent, account: null }
    }
  }

  private entry(agent: AgentKind, account: string | null): Known {
    const key = keyOf(agent, account)
    let known = this.known.get(key)
    if (!known) {
      known = { usage: null, source: null, updatedAt: null, readAt: null, failedAt: null, seen: new Map() }
      this.known.set(key, known)
    }
    return known
  }
}

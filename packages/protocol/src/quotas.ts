import type { AgentKind, BuiltinAgent } from './events.js'
import type { AgentUsage } from './usage.js'

/**
 * Subscription quotas of the accounts someone can draw on, as the server last knew them: each
 * enabled CLI's own login on the server, and that person's additional accounts.
 *
 * Figures come from two places. A usage read asks the account (`/api/agents/:agent/usage`); a
 * session drawing on the account reports the window it uses with each turn, for nothing. A read
 * starts a CLI process, and for a Claude subscription added with a token it spends a short model
 * turn on the very quota it measures: the board keeps what came last rather than asking again.
 */
export type QuotaSource = 'read' | 'session'

/** `turn`: reading spends a short model turn on the account, so nothing reads it unasked. */
export type QuotaReadCost = 'free' | 'turn'

export interface QuotaSubject {
  agent: AgentKind
  /** Additional account; null for the CLI's own login on the server. */
  account: string | null
  /** The additional account's name; null for the CLI's own login. */
  label: string | null
  /** Last known figures; null until a read or a session told them. */
  usage: AgentUsage | null
  source: QuotaSource | null
  /** When the figures were last told, in milliseconds. */
  updatedAt: number | null
  /**
   * Last full read, in milliseconds; null while only sessions told about the account. A session
   * reports the one window it draws on, a read gives them all.
   */
  readAt: number | null
  readCost: QuotaReadCost
  /** Last failed read, in milliseconds: automatic reads wait before trying again. */
  failedAt: number | null
}

export interface QuotasDto {
  subjects: QuotaSubject[]
}

/** CLIs whose accounts have plan limits to watch. OpenCode bills whatever provider it points at. */
export const QUOTA_AGENTS: BuiltinAgent[] = ['claude', 'codex', 'copilot', 'grok', 'antigravity']

export function hasPlanLimits(agent: AgentKind): boolean {
  return QUOTA_AGENTS.some(kind => kind === agent)
}

/** A little past the server's own cache (5 min): earlier, a read would only get the same figure back. */
const STALE_MS = 6 * 60_000
/** A login that failed to answer is not asked again at each refresh: a broken CLI would spawn in a loop. */
const RETRY_AFTER_FAILURE_MS = 15 * 60_000

/**
 * A free read is due when the account was never read, or its last read is older than the cache: a
 * session's figure covers only the window it draws on, so it does not replace a read.
 */
export function quotaReadDue(subject: Pick<QuotaSubject, 'readCost' | 'failedAt' | 'readAt'>, now: number, failedHere?: number): boolean {
  if (subject.readCost !== 'free') return false
  const failedAt = Math.max(subject.failedAt ?? 0, failedHere ?? 0)
  if (now - failedAt < RETRY_AFTER_FAILURE_MS) return false
  return subject.readAt === null || now - subject.readAt > STALE_MS
}

/** CLIs whose additional accounts each get a private home. A login billed per request
 * has no subscription window to query, whichever machine displays the account. */
export type HomeAccountAgent = 'codex' | 'grok' | 'copilot' | 'antigravity'
type Billing = (authMode?: string | null) => 'apiKey' | 'plan'
const planOrKey: Billing = mode => mode === 'apiKey' ? 'apiKey' : 'plan'
export const accountBilling: Record<HomeAccountAgent, Billing> = {
  codex: planOrKey,
  grok: planOrKey,
  copilot: () => 'plan',
  antigravity: mode => mode?.startsWith('oauth-') ? 'plan' : 'apiKey',
}

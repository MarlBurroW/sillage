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

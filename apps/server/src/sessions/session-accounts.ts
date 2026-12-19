import type { ConversationRow } from '@sillage/db'
import { configAccount, type AgentConfig, type AgentKind } from '@sillage/protocol'
import type { AccountProviders } from '../agents/accounts.js'
import type { EventLog } from '../events/event-log.js'
import { notFound } from '../http/errors.js'

/** Which account a session runs on: the environment its CLI starts with and the home each CLI keeps per account. */
export class SessionAccounts {
  constructor(
    private readonly log: EventLog,
    private readonly providers: AccountProviders,
  ) {}

  /**
   * Variables placing the selected account ahead of the CLI's stored sign-in (a home, or a Claude
   * token probed on 2.1.296), plus those every session of the CLI gets. Missing, deleted or
   * foreign accounts named by a shared project's configuration do not block the start, except
   * where the provider refuses: the session falls back on the CLI's sign-in and the conversation
   * says so, because a different subscription pays.
   */
  accountEnv(conversation: ConversationRow, config: AgentConfig): Record<string, string> {
    const provider = this.providers.get(config.agent)
    const base = provider.sessionEnv?.(conversation.userId) ?? {}
    const accountId = configAccount(config)
    if (!accountId) return base
    const resolved = provider.resolve(conversation.userId, accountId)
    if ('credential' in resolved) return { ...resolved.env, ...base }
    if (resolved.refuse) throw notFound(resolved.missing, resolved.message)
    this.log.append(conversation.id, { type: 'error', code: resolved.missing, message: resolved.message, recoverable: true })
    return base
  }

  /** Label of the extra Claude account a session runs on; null for the CLI's own sign-in or a missing account. */
  claudeAccountLabel(conversation: ConversationRow, config: AgentConfig): string | null {
    const accountId = config.agent === 'claude' ? config.account : null
    if (!accountId) return null
    return this.providers.get('claude').list(conversation.userId).find((account) => account.id === accountId)?.label ?? null
  }

  /** Home an extra account keeps for its CLI, undefined for the CLI's own sign-in; 404 for an account the person has not signed in. */
  home(agent: AgentKind, userId: string, accountId: string | null): string | undefined {
    const provider = this.providers.get(agent)
    if (!provider.home) throw new Error(`The CLI "${agent}" keeps no home per account.`)
    return provider.home(userId, accountId)
  }

  /** The CLI reported the account signed out mid-session. */
  signedOut(agent: AgentKind, accountId: string): void {
    this.providers.get(agent).signedOut?.(accountId)
  }

  /** Credential handed to an adapter's model catalog for the account the configuration names: plans differ in which models they list. */
  catalogCredential(userId: string, config: AgentConfig): string | undefined {
    const provider = this.providers.get(config.agent)
    const accountId = configAccount(config)
    if (!accountId) return undefined
    const credential = provider.credential(userId, accountId)
    if (credential === null) throw notFound('agent_account_not_found', provider.unknownAccount)
    return credential
  }
}

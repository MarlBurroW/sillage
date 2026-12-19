import type { AccountProvider, AccountResolution, ExtraAccount } from '../agents/accounts.js'
import { claudeCredential } from '../agents/claude/credential.js'
import type { ClaudeLoginService } from './login.js'
import type { ClaudeAccountStore } from './store.js'

/**
 * Claude accounts are tokens, not homes: the session gets the account's secret in a variable that
 * takes precedence over the CLI's stored sign-in, and every session shares the CLI's own
 * configuration directory.
 */
export class ClaudeAccountProvider implements AccountProvider {
  readonly agent = 'claude' as const
  readonly unknownAccount = 'Unknown Claude account.'

  constructor(
    readonly store: ClaudeAccountStore,
    readonly login: ClaudeLoginService,
  ) {}

  /** Always ready: a token either works or fails at its first turn. A subscription learns its limits from a turn; an API key has no plan to watch. */
  list(userId: string): ExtraAccount[] {
    return this.store.list(userId).map((account) => ({
      id: account.id,
      label: account.label,
      ready: true,
      quota: account.kind === 'oauth' ? 'turn' : null,
    }))
  }

  /** Missing or foreign accounts do not block the start: the session falls back on the CLI's sign-in and says so, because another subscription pays. */
  resolve(userId: string, accountId: string): AccountResolution {
    const resolved = this.store.resolveToken(userId, accountId)
    if (!resolved) {
      return {
        missing: 'claude_account_missing',
        message: "Le compte Claude choisi pour cette conversation n'existe plus : la session repart sur la connexion du CLI.",
      }
    }
    return {
      credential: claudeCredential(resolved.kind, resolved.token),
      // Both override stored CLI authentication; noninteractive API keys are accepted
      // without prompts (probed 2.1.296).
      env: resolved.kind === 'apiKey' ? { ANTHROPIC_API_KEY: resolved.token } : { CLAUDE_CODE_OAUTH_TOKEN: resolved.token },
    }
  }

  /** Kind and token together: the catalog probes under either, the usage probe only under tokens. */
  credential(userId: string, accountId: string): string | null {
    const resolved = this.store.resolveToken(userId, accountId)
    return resolved ? claudeCredential(resolved.kind, resolved.token) : null
  }
}

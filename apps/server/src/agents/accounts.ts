import { accountBilling, isAcpAgent, type AgentKind, type BuiltinAgent, type HomeAccountAgent, type QuotaReadCost } from '@sillage/protocol'
import type { HostLoginProvider } from '../host-logins.js'
import { notFound } from '../errors.js'

/**
 * Extra accounts, one provider per agent type. Sessions, catalogs, quotas, usage reads, host
 * sign-ins and shutdown all go through these providers, so a CLI gaining accounts registers one
 * provider (`account-kits.ts`) instead of adding a branch to each of them.
 *
 * Kept next to the agent registry rather than inside its adapters: adapters are built from the
 * configuration alone, while accounts need the database, the secrets key and login services that
 * drive the CLI the registry resolves.
 *
 * Accounts are personal (scope rule): every method takes the owner along with the id, because a
 * shared project's configuration may name someone else's account, which must reach neither this
 * person's sessions nor their reads.
 */

/** An extra account as seen outside its own settings page: the quota board, a session's account note. */
export interface ExtraAccount {
  id: string
  label: string
  /** Signed in, so sessions, catalogs and quota reads may use it. */
  ready: boolean
  /** What reading its quota costs; null when there is no plan to watch (a Claude API key). */
  quota: QuotaReadCost | null
}

/** What a session started on an extra account gets, or why it cannot have it. */
export type AccountResolution =
  | {
      /** Names the account to the adapter's catalogs and quota reads, as `credential()` does. */
      credential: string
      /** Variables the CLI starts with, ahead of its own stored sign-in. */
      env: Record<string, string>
    }
  | {
      /** Code of the notice the conversation shows, or of the 404 when `refuse`. */
      missing: string
      message: string
      /**
       * The session must not start rather than fall back on the CLI's own sign-in: for Antigravity
       * an unavailable Google account never silently changes who pays for the request.
       */
      refuse?: true
    }

/** The part of a CLI's login service the daemon drives without knowing the CLI. */
export interface AccountLogin {
  /** Ends sign-ins still waiting: a device-code wait would outlive the daemon, its half-made home left. */
  closeAll(): Promise<void>
  /** Told when the CLI's own sign-in was renewed from Sillage; absent where Sillage does not renew it. */
  onHostSignedIn?(listener: () => Promise<void>): void
}

export interface AccountProvider {
  readonly agent: AgentKind
  /** The person's extra accounts for this CLI, in label order; empty for CLIs without any. */
  list(userId: string): ExtraAccount[]
  /** The account a session starts on. Called only when its configuration names one. */
  resolve(userId: string, accountId: string): AccountResolution
  /**
   * Names the account to catalogs, quota reads and commands: its home for CLIs keeping one per
   * account, the encoded token for Claude. Null when the person has no such signed-in account.
   */
  credential(userId: string, accountId: string): string | null
  /** Message of the 404 for an account `credential` does not find. */
  readonly unknownAccount: string
  /**
   * Home the CLI keeps for the account, undefined for the CLI's own sign-in; throws the 404 for an
   * account `credential` does not find. Only CLIs keeping a home per account have one.
   */
  home?(userId: string, accountId: string | null): string | undefined
  /** Variables every session of this CLI gets, on an extra account or not. */
  sessionEnv?(userId: string): Record<string, string>
  /** The CLI reported mid-session that the account's sign-in is gone: pickers stop offering it. */
  signedOut?(accountId: string): void
  /** Null for CLIs Sillage signs nothing in for. */
  readonly login: AccountLogin | null
  /** Device-code renewal of the CLI's own sign-in, for the CLIs listed in `HOST_LOGIN_AGENTS`. */
  readonly hostLogin?: HostLoginProvider
}

export type AccountProviderMap = Partial<Record<BuiltinAgent, AccountProvider>>

/**
 * The registered providers. `kits` keeps each one's own type, so the routes specific to a CLI
 * reach its store and login service; everything else asks `get`.
 */
export class AccountProviders<Kits extends AccountProviderMap = AccountProviderMap> {
  constructor(readonly kits: Kits) {}

  /**
   * An added agent has its own sign-in only. Throws for a CLI nobody registered: falling back on
   * another CLI's accounts once started an unknown CLI on the host sign-in with a misleading
   * `codex_account_missing`.
   */
  get(agent: AgentKind): AccountProvider {
    if (isAcpAgent(agent)) return new NoAccountProvider(agent)
    const provider = this.kits[agent]
    if (!provider) throw new Error(`No account provider is registered for the CLI "${agent}".`)
    return provider
  }

  all(): AccountProvider[] {
    return Object.values(this.kits).filter((provider): provider is AccountProvider => provider !== undefined)
  }

  /** Ends every CLI's pending sign-ins, each on its own: one that throws must not leave the others waiting. */
  async closeAll(): Promise<void> {
    const failures: unknown[] = []
    for (const { login } of this.all()) {
      try {
        await login?.closeAll()
      } catch (err) {
        failures.push(err)
      }
    }
    if (failures.length > 0) throw new AggregateError(failures, 'Some account sign-ins did not close.')
  }
}

/** What a home provider reads and writes in a CLI's account rows. */
export interface HomeAccountStore {
  list(ownerId: string): { id: string; label: string; status: 'pending' | 'ready'; authMode?: string | null }[]
  find(ownerId: string, id: string): { id: string; status: 'pending' | 'ready' } | undefined
}

/** A CLI's per-account homes: created on demand, links refreshed on each call. */
export interface AccountHomes {
  ensure(accountId: string): string
  connected(accountId: string): boolean
}

/** What differs between the CLIs keeping a home per account. */
export interface HomeAccountRules<Store extends HomeAccountStore, Homes extends AccountHomes> {
  agent: HomeAccountAgent
  /** Variable pointing the CLI at the account's home. */
  homeVariable: string
  unknownAccount: string
  /**
   * Notice a conversation shows when its account is gone (`gone`) or never signed in
   * (`signedOut`), before the session falls back on the CLI's own sign-in. Null when the session
   * must not start instead (see `AccountResolution.refuse`).
   */
  fallback: { code: string; gone: string; signedOut: string } | null
  /**
   * Sessions also need the home's own sign-in, not just a ready row: for Copilot a home without
   * one would let the GitHub CLI's login answer for it.
   */
  checkHomeSignIn?: boolean
  /** Writes the signed-out identity into the account's row. */
  clearIdentity(store: Store, accountId: string): void
  sessionEnv?(homes: Homes, userId: string): Record<string, string>
}

/**
 * Codex, Grok, Copilot and Antigravity: one private home per account holding its sign-in, the
 * rest linked to the user's own home. Rows say whether an account is signed in; the home is the
 * credential adapters receive.
 */
export class HomeAccountProvider<Store extends HomeAccountStore, Homes extends AccountHomes, Login extends AccountLogin | null>
implements AccountProvider {
  readonly agent: HomeAccountAgent
  readonly unknownAccount: string
  readonly store: Store
  readonly homes: Homes
  readonly login: Login
  readonly hostLogin: HostLoginProvider | undefined

  constructor(
    private readonly rules: HomeAccountRules<Store, Homes>,
    kit: { store: Store; homes: Homes; login: Login; hostLogin?: HostLoginProvider },
  ) {
    this.agent = rules.agent
    this.unknownAccount = rules.unknownAccount
    this.store = kit.store
    this.homes = kit.homes
    this.login = kit.login
    this.hostLogin = kit.hostLogin
  }

  list(userId: string): ExtraAccount[] {
    return this.store.list(userId).map((account) => ({
      id: account.id, label: account.label, ready: account.status === 'ready',
      quota: accountBilling[this.agent](account.authMode) === 'plan' ? 'free' : null,
    }))
  }

  resolve(userId: string, accountId: string): AccountResolution {
    const account = this.store.find(userId, accountId)
    // Accounts never signed in count as absent: without a sign-in in its home the CLI rejects turns.
    const signedIn = account?.status === 'ready' && (!this.rules.checkHomeSignIn || this.homes.connected(account.id))
    if (!account || !signedIn) {
      const fallback = this.rules.fallback
      if (!fallback) return { missing: 'agent_account_not_found', message: this.unknownAccount, refuse: true }
      return { missing: fallback.code, message: account ? fallback.signedOut : fallback.gone }
    }
    const home = this.homes.ensure(account.id)
    return { credential: home, env: { [this.rules.homeVariable]: home } }
  }

  credential(userId: string, accountId: string): string | null {
    const account = this.store.find(userId, accountId)
    return account?.status === 'ready' ? this.homes.ensure(account.id) : null
  }

  home(userId: string, accountId: string | null): string | undefined {
    if (!accountId) return undefined
    const home = this.credential(userId, accountId)
    if (home === null) throw notFound('agent_account_not_found', this.unknownAccount)
    return home
  }

  sessionEnv(userId: string): Record<string, string> {
    return this.rules.sessionEnv?.(this.homes, userId) ?? {}
  }

  signedOut(accountId: string): void {
    this.rules.clearIdentity(this.store, accountId)
  }
}

/**
 * For CLIs without extra accounts. OpenCode signs in per model provider (API keys, OAuth) in its
 * single auth store, which an administrator manages for the whole instance on the providers page
 * (`routes/opencode-providers.ts`, `OpencodeCustomProviders`); nothing there belongs to one
 * person, so there is nothing to list or resolve per account. Its configuration has no `account`
 * field, so sessions never ask, and reads naming an account answer 404 as before.
 */
export class NoAccountProvider implements AccountProvider {
  readonly login = null
  readonly unknownAccount = 'Unknown account for this CLI.'

  constructor(readonly agent: AgentKind) {}

  list(): ExtraAccount[] {
    return []
  }

  resolve(): AccountResolution {
    return { missing: 'agent_account_not_found', message: this.unknownAccount, refuse: true }
  }

  credential(): string | null {
    return null
  }
}

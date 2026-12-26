import type { Db } from '@sillage/db'
import type { AgentKind, BuiltinAgent } from '@sillage/protocol'
import type { Paths } from '../config.js'
import { AntigravityAccountHomes } from '../antigravity-accounts/homes.js'
import { AntigravityLoginService } from '../antigravity-accounts/login.js'
import { AntigravityAccountStore } from '../antigravity-accounts/store.js'
import { ClaudeLoginService } from '../claude-accounts/login.js'
import { ClaudeAccountProvider } from '../claude-accounts/provider.js'
import { ClaudeAccountStore } from '../claude-accounts/store.js'
import { CodexAccountHomes } from '../codex-accounts/homes.js'
import { CodexLoginService } from '../codex-accounts/login.js'
import { CodexAccountStore } from '../codex-accounts/store.js'
import { CopilotAccountHomes } from '../copilot-accounts/homes.js'
import { CopilotLoginService } from '../copilot-accounts/login.js'
import { CopilotAccountStore } from '../copilot-accounts/store.js'
import { GrokAccountHomes } from '../grok-accounts/homes.js'
import { GrokLoginService } from '../grok-accounts/login.js'
import { GrokAccountStore } from '../grok-accounts/store.js'
import { HomeAccountProvider, NoAccountProvider, type AccountProvider, type HomeAccountRules } from './accounts.js'

/**
 * Each agent type's account provider, with the store, homes and login service it is built on:
 * the table the daemon iterates for sessions, routes, host sign-ins and shutdown. A CLI gaining
 * accounts adds a row here; `satisfies` below fails the typecheck for an agent type without one.
 */
export interface AccountKits {
  claude: ClaudeAccountProvider
  codex: HomeAccountProvider<CodexAccountStore, CodexAccountHomes, CodexLoginService>
  opencode: NoAccountProvider
  grok: HomeAccountProvider<GrokAccountStore, GrokAccountHomes, GrokLoginService>
  antigravity: HomeAccountProvider<AntigravityAccountStore, AntigravityAccountHomes, AntigravityLoginService>
  copilot: HomeAccountProvider<CopilotAccountStore, CopilotAccountHomes, CopilotLoginService>
}

/** The agent types keeping a home per account, whose account routes share one registration. */
export type HomeAccountAgent = 'codex' | 'grok' | 'copilot' | 'antigravity'

// The notices below land in the conversation as they are: French, like the journal's other
// server-written notices.

/** A Codex account home, where only `auth.json` is the account's own. */
export const CODEX_ACCOUNT_RULES: HomeAccountRules<CodexAccountStore, CodexAccountHomes> = {
  agent: 'codex',
  homeVariable: 'CODEX_HOME',
  unknownAccount: 'Unknown connected Codex account.',
  fallback: {
    code: 'codex_account_missing',
    gone: "Le compte Codex choisi pour cette conversation n'existe plus : la session repart sur la connexion du CLI.",
    signedOut: "Le compte Codex choisi pour cette conversation n'est pas connecté : la session repart sur la connexion du CLI.",
  },
  clearIdentity: (store, id) => store.setIdentity(id, { authMode: null, email: null, planType: null }),
}

/** Grok follows Codex: a `GROK_HOME` per account, its sign-in inside. */
export const GROK_ACCOUNT_RULES: HomeAccountRules<GrokAccountStore, GrokAccountHomes> = {
  agent: 'grok',
  homeVariable: 'GROK_HOME',
  unknownAccount: 'Unknown connected Grok account.',
  fallback: {
    code: 'grok_account_missing',
    gone: "Le compte Grok choisi pour cette conversation n'existe plus : la session repart sur la connexion du CLI.",
    signedOut: "Le compte Grok choisi pour cette conversation n'est pas connecté : la session repart sur la connexion du CLI.",
  },
  clearIdentity: (store, id) => store.setIdentity(id, { authMode: null, email: null, plan: null }),
}

/** Copilot follows Grok, the home's sign-in checked as well as the row (see `checkHomeSignIn`). */
export const COPILOT_ACCOUNT_RULES: HomeAccountRules<CopilotAccountStore, CopilotAccountHomes> = {
  agent: 'copilot',
  homeVariable: 'COPILOT_HOME',
  unknownAccount: 'Unknown connected Copilot account.',
  fallback: {
    code: 'copilot_account_missing',
    gone: "Le compte Copilot choisi pour cette conversation n'existe plus : la session repart sur la connexion de la machine.",
    signedOut: "Le compte Copilot choisi pour cette conversation n'est pas connecté : la session repart sur la connexion de la machine.",
  },
  checkHomeSignIn: true,
  clearIdentity: (store, id) => store.setIdentity(id, null),
}

/**
 * Antigravity refuses a session on an unavailable Google account instead of falling back, and
 * every session, extra account or not, keeps its histories under the owner's shared root.
 */
export const ANTIGRAVITY_ACCOUNT_RULES: HomeAccountRules<AntigravityAccountStore, AntigravityAccountHomes> = {
  agent: 'antigravity',
  homeVariable: 'GEMINI_HOME',
  unknownAccount: 'Unknown connected Google account.',
  fallback: null,
  clearIdentity: (store, id) => store.setIdentity(id, { authMode: null, email: null, plan: null }),
  sessionEnv: (homes, userId) => ({ SILLAGE_ANTIGRAVITY_SESSION_ROOT: homes.sessions(userId) }),
}

export interface AccountKitDeps {
  db: Db
  /** Encrypts Claude tokens, like git credentials. */
  key: Buffer
  paths: Pick<Paths, 'codexAccounts' | 'grokAccounts' | 'copilotAccounts' | 'antigravityAccounts'>
  /** Logins drive the CLI resolved as conversations do: Sillage-managed binaries before PATH ones. */
  executable(agent: AgentKind): Promise<string>
  /** Antigravity stops an account's sessions before its credentials change or go. */
  stopAntigravityAccount(accountId: string): Promise<void>
}

export function createAccountKits(deps: AccountKitDeps): AccountKits {
  const { db, paths } = deps
  const binary = (agent: AgentKind) => () => deps.executable(agent)

  const claudeStore = new ClaudeAccountStore(db, deps.key)
  const claude = new ClaudeAccountProvider(claudeStore, new ClaudeLoginService(claudeStore, binary('claude')))

  const codexStore = new CodexAccountStore(db)
  const codexHomes = new CodexAccountHomes(paths.codexAccounts)
  const codexLogin = new CodexLoginService(codexHomes, codexStore, binary('codex'))
  const codex = new HomeAccountProvider(CODEX_ACCOUNT_RULES, { store: codexStore, homes: codexHomes, login: codexLogin, hostLogin: codexLogin })

  const grokStore = new GrokAccountStore(db)
  const grokHomes = new GrokAccountHomes(paths.grokAccounts)
  const grokLogin = new GrokLoginService(grokHomes, grokStore, binary('grok'))
  const grok = new HomeAccountProvider(GROK_ACCOUNT_RULES, { store: grokStore, homes: grokHomes, login: grokLogin, hostLogin: grokLogin })

  const copilotStore = new CopilotAccountStore(db)
  const copilotHomes = new CopilotAccountHomes(paths.copilotAccounts)
  const copilotLogin = new CopilotLoginService(copilotHomes, copilotStore, binary('copilot'))
  const copilot = new HomeAccountProvider(COPILOT_ACCOUNT_RULES, { store: copilotStore, homes: copilotHomes, login: copilotLogin, hostLogin: copilotLogin })

  const antigravityStore = new AntigravityAccountStore(db)
  // Native histories are shared per owner, so a home needs to know whose account it is.
  const antigravityHomes = new AntigravityAccountHomes(paths.antigravityAccounts, (id) => antigravityStore.ownerOf(id))
  const antigravityLogin = new AntigravityLoginService(antigravityHomes, antigravityStore, binary('antigravity'), (id) => deps.stopAntigravityAccount(id))
  const antigravity = new HomeAccountProvider(ANTIGRAVITY_ACCOUNT_RULES, { store: antigravityStore, homes: antigravityHomes, login: antigravityLogin })

  return {
    claude,
    codex,
    opencode: new NoAccountProvider('opencode'),
    grok,
    antigravity,
    copilot,
  } satisfies Record<BuiltinAgent, AccountProvider>
}

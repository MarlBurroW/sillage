import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { CLI_DEFAULT, withEffort } from '@sillage/protocol'
import type {
  AgentConfigOf,
  AgentKind,
  AntigravityAccount,
  AntigravityLoginStatusDto,
  ClaudeAccount,
  CodexAccount,
  CopilotAccount,
  DeviceLoginStatusDto,
  GrokAccount,
  StartAntigravityLogin,
} from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'

/**
 * Additional CLI accounts of the current user, one source per CLI. Every CLI's routes follow
 * `/api/${agent}-accounts`, so one set of hooks serves them all; what really differs between CLIs
 * (how an account signs in, what it pays with) is data in `ACCOUNT_SOURCES`. Hooks never see
 * secrets: the server keeps them, and only API keys travel outbound.
 *
 * Claude belongs here for its list only. Its accounts are created by its own form once a token is
 * in hand (`claude-accounts.ts`), while the other CLIs create an account first and sign it in
 * within its private home.
 */

/** CLIs whose additional accounts each get a home of their own, signed in by the CLI itself. */
export type HomeAccountAgent = 'codex' | 'grok' | 'copilot' | 'antigravity'
/** CLIs with additional accounts. OpenCode has providers instead, shared by the whole machine. */
export type ExtraAccountAgent = 'claude' | HomeAccountAgent

interface Accounts {
  claude: ClaudeAccount
  codex: CodexAccount
  grok: GrokAccount
  copilot: CopilotAccount
  antigravity: AntigravityAccount
}
export type AgentAccount<A extends ExtraAccountAgent = ExtraAccountAgent> = Accounts[A]
export type HomeAccount = AgentAccount<HomeAccountAgent>

type KeyOrDeviceCode = { type: 'deviceCode' } | { type: 'apiKey'; apiKey: string }
/** What starting a sign-in sends. Copilot has only the device code, so its route reads no type. */
interface StartBodies {
  codex: KeyOrDeviceCode
  grok: KeyOrDeviceCode
  copilot: Record<string, never>
  antigravity: StartAntigravityLogin
}
export type StartLoginBody<A extends HomeAccountAgent = HomeAccountAgent> = StartBodies[A]

/** Sign-in progress. Antigravity's has no code to type: Google's page approves in place. */
interface LoginStatuses {
  codex: DeviceLoginStatusDto
  grok: DeviceLoginStatusDto
  copilot: DeviceLoginStatusDto
  antigravity: AntigravityLoginStatusDto
}
type AccountLoginStatus<A extends HomeAccountAgent = HomeAccountAgent> = LoginStatuses[A]

/** How an account signs in from Sillage. `google` is Antigravity's browser authorization. */
type SignInMethod = 'deviceCode' | 'apiKey' | 'google'

/** An account as screens outside settings show it, the same for every CLI. */
export interface AccountSummary {
  id: string
  label: string
  /** Signed in and usable: a home still waiting for its sign-in would reject turns. */
  ready: boolean
  /** `plan` has a subscription whose quota can be read; `apiKey` pays per use, with nothing to gauge. */
  kind: 'plan' | 'apiKey'
}

interface AccountSource<A extends ExtraAccountAgent> {
  /** The CLI's name in shared texts that take `{cli}`: “Asking {cli}…”. */
  cli: string
  /**
   * Ways to sign an account in, in the order offered. Empty for Claude, whose form takes a token
   * before the account exists.
   */
  signIn: readonly SignInMethod[]
  /**
   * Body that starts a device-code sign-in, when not `{ type: 'deviceCode' }`: Copilot has no
   * other method, so its route reads no type.
   */
  deviceCodeBody?: StartLoginBody
  /**
   * Accounts get a home of their own, created empty and then signed in by the CLI. False for
   * Claude, whose form creates the account once a token is in hand. Typed from `HomeAccountAgent`,
   * so the flag cannot disagree with the account and sign-in types above.
   */
  home: A extends HomeAccountAgent ? true : false
  /** The CLI's model list depends on which account signed in, so signing in or out rereads it. */
  modelsFollowSignIn: boolean
  /**
   * The quota is learnt from the account's model calls (Copilot reads its budget off each turn's
   * reply), so before a first turn a usage without limits means not read yet rather than no
   * limits. The draft then says when the gauge will appear instead of saying there is none.
   */
  quotaFromTurns: boolean
  /**
   * A turn on an account the server can no longer use (deleted, or never signed in) runs on the
   * CLI's own sign-in instead, as the server's account rules say (`fallback` in
   * `account-kits.ts`, `ClaudeAccountProvider.resolve`). False for Antigravity, which refuses it.
   */
  fallsBackToSignIn: boolean
  toSummary: (account: AgentAccount<A>) => AccountSummary
}

export const ACCOUNT_SOURCES: { [A in ExtraAccountAgent]: AccountSource<A> } = {
  claude: {
    cli: 'Claude',
    signIn: [],
    home: false,
    modelsFollowSignIn: false,
    // An extra subscription also learns its limits from its last reply, but the server marks that
    // case itself (`limitsUnread`).
    quotaFromTurns: false,
    fallsBackToSignIn: true,
    // Claude accounts are usable from creation: the token is the sign-in.
    toSummary: (account) => ({ id: account.id, label: account.label, ready: true, kind: account.kind === 'oauth' ? 'plan' : 'apiKey' }),
  },
  codex: {
    cli: 'Codex',
    signIn: ['deviceCode', 'apiKey'],
    home: true,
    modelsFollowSignIn: false,
    quotaFromTurns: false,
    fallsBackToSignIn: true,
    toSummary: (account) => ({ id: account.id, label: account.label, ready: account.status === 'ready', kind: account.authMode === 'apiKey' ? 'apiKey' : 'plan' }),
  },
  grok: {
    cli: 'Grok',
    signIn: ['deviceCode', 'apiKey'],
    home: true,
    modelsFollowSignIn: false,
    quotaFromTurns: false,
    fallsBackToSignIn: true,
    // Same rule as Codex: an xAI key has no credit allowance to probe.
    toSummary: (account) => ({ id: account.id, label: account.label, ready: account.status === 'ready', kind: account.authMode === 'apiKey' ? 'apiKey' : 'plan' }),
  },
  copilot: {
    cli: 'Copilot',
    signIn: ['deviceCode'],
    deviceCodeBody: {},
    home: true,
    modelsFollowSignIn: false,
    quotaFromTurns: true,
    fallsBackToSignIn: true,
    // Every Copilot account has a plan budget, read from its own last turn.
    toSummary: (account) => ({ id: account.id, label: account.label, ready: account.status === 'ready', kind: 'plan' }),
  },
  antigravity: {
    cli: 'Antigravity',
    signIn: ['google', 'apiKey'],
    home: true,
    modelsFollowSignIn: true,
    quotaFromTurns: false,
    fallsBackToSignIn: false,
    // Only a Google account has a quota to read; a Gemini key or the Agent Platform bills per use.
    toSummary: (account) => ({ id: account.id, label: account.label, ready: account.status === 'ready', kind: account.authMode?.startsWith('oauth-') ? 'plan' : 'apiKey' }),
  },
}

/** False for OpenCode, and for a CLI a newer server knows but this build does not. */
export function isExtraAccountAgent(agent: AgentKind | null): agent is ExtraAccountAgent {
  return agent !== null && Object.hasOwn(ACCOUNT_SOURCES, agent)
}

/**
 * Whether `agent`'s accounts each get a home the CLI signs in (`home`): every CLI with accounts
 * but Claude, whose own form adds them.
 */
export function isHomeAccountAgent(agent: ExtraAccountAgent): agent is HomeAccountAgent {
  return ACCOUNT_SOURCES[agent].home
}

/** Configurations that name an account: those of the CLIs in `ACCOUNT_SOURCES`. */
export type AccountConfig = AgentConfigOf<ExtraAccountAgent>

/**
 * The configuration on another account, `null` being the CLI's own sign-in. When the CLI's model
 * list depends on the account (`modelsFollowSignIn`), the saved model and effort may not exist on
 * the new one, so they go back to the CLI's choice rather than fail the next turn.
 */
export function withAccount<C extends AccountConfig>(config: C, account: string | null): C {
  const next = { ...config, account }
  return ACCOUNT_SOURCES[config.agent].modelsFollowSignIn ? withEffort({ ...next, model: CLI_DEFAULT }, CLI_DEFAULT) : next
}

/** Each account as screens outside settings show it. */
export function summarize<A extends ExtraAccountAgent>(agent: A, accounts: readonly AgentAccount<A>[]): AccountSummary[] {
  const source: AccountSource<A> = ACCOUNT_SOURCES[agent]
  return accounts.map((account) => source.toSummary(account))
}

/**
 * Outside `queryKeys.agentAccounts`, not nested under it, for the same reason as Claude's login (see
 * `claude-accounts.ts`): invalidating the list must not reread a sign-in whose completion
 * invalidates the list.
 */
const loginKey = (agent: HomeAccountAgent, id: string) => ['agent-login', agent, id]
const listPath = (agent: ExtraAccountAgent) => `/api/${agent}-accounts`
const accountPath = (agent: ExtraAccountAgent, id: string) => `${listPath(agent)}/${encodeURIComponent(id)}`

/** The list changes only from settings, which invalidates it itself. */
const LIST_STALE_TIME = 60 * 60 * 1000
const fetchList = <A extends ExtraAccountAgent>(agent: A) => () => api.get<{ accounts: AgentAccount<A>[] }>(listPath(agent))

/** The account list query, shared with `useClaudeAccounts` so Claude's screens read the same cache. */
export function accountListQuery<A extends ExtraAccountAgent>(agent: A) {
  return { queryKey: queryKeys.agentAccounts.ofAgent(agent), queryFn: fetchList(agent), staleTime: LIST_STALE_TIME }
}

/**
 * One CLI's accounts, as the server lists them and as summaries. `agent` may change between renders
 * (a draft switching CLI): one query keyed by the CLI follows it, where screens used to call one
 * hook per CLI and pick by name. Null reads nothing. `query` is for the page that lists them, which
 * says why there are none.
 */
export function useAgentAccounts<A extends ExtraAccountAgent>(agent: A | null, enabled = true) {
  const query = useQuery({
    queryKey: queryKeys.agentAccounts.ofAgent(agent),
    queryFn: agent === null ? skipToken : fetchList(agent),
    enabled,
    staleTime: LIST_STALE_TIME,
  })
  const accounts = query.data?.accounts
  const summaries = useMemo(() => (agent !== null && accounts ? summarize(agent, accounts) : undefined), [agent, accounts])
  return { accounts, summaries, query }
}

/**
 * The account whose model catalog a configuration reads, given the CLI's accounts (`undefined`
 * while they load). An account the server can no longer use gets a 404 for its catalog, but the
 * configuration's turns run on the CLI's own sign-in, so the catalog is that sign-in's. Where the
 * turn is refused instead (Antigravity), the saved account stays and its catalog is unavailable,
 * like the turn. Kept as saved until the list is known, so a loading list does not probe the CLI's
 * sign-in for nothing.
 */
export function catalogAccount(agent: AgentKind | null, account: string | null, accounts: readonly AccountSummary[] | undefined): string | null {
  if (!account || !accounts || !isExtraAccountAgent(agent) || !ACCOUNT_SOURCES[agent].fallsBackToSignIn) return account
  return accounts.some((entry) => entry.id === account && entry.ready) ? account : null
}

/** `catalogAccount` with the CLI's account list, read only when a configuration names an account. */
export function useCatalogAccount(agent: AgentKind | null, account: string | null): string | null {
  const { summaries } = useAgentAccounts(account && isExtraAccountAgent(agent) ? agent : null)
  return catalogAccount(agent, account, summaries)
}

/** What a sign-in or sign-out changes beyond the login itself: the list, usage, maybe models. */
function refreshAfterSignIn(queryClient: QueryClient, agent: HomeAccountAgent) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.agentAccounts.ofAgent(agent) })
  void queryClient.invalidateQueries({ queryKey: queryKeys.usage.root() })
  if (ACCOUNT_SOURCES[agent].modelsFollowSignIn) void queryClient.invalidateQueries({ queryKey: queryKeys.agents.ofAgent(agent) })
}

/**
 * Creates an empty account, to sign in next. The CLI goes with the call: onboarding creates for
 * whichever CLI its row shows.
 */
export function useCreateAgentAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ agent, label }: { agent: HomeAccountAgent; label: string }) => api.post<HomeAccount>(listPath(agent), { label }),
    onSuccess: (_account, { agent }) => void queryClient.invalidateQueries({ queryKey: queryKeys.agentAccounts.ofAgent(agent) }),
  })
}

export function useRenameAgentAccount(agent: HomeAccountAgent) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) => api.patch<void>(accountPath(agent, id), { label }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.agentAccounts.ofAgent(agent) }),
  })
}

export function useDeleteAgentAccount(agent: HomeAccountAgent) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(accountPath(agent, id)),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.agentAccounts.ofAgent(agent) }),
  })
}

/**
 * Sign-in progress, polled every two seconds while it waits: the code is confirmed, or Google
 * approves, in another browser, and the card must show the account signed in without a reload.
 */
export function useAccountLoginStatus<A extends HomeAccountAgent>(agent: A, id: string, watch: boolean) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: loginKey(agent, id),
    queryFn: async () => {
      const status = await api.get<AccountLoginStatus<A>>(`${accountPath(agent, id)}/login`)
      if (status.state === 'done') refreshAfterSignIn(queryClient, agent)
      return status
    },
    refetchInterval: (query) => (watch || query.state.data?.state === 'pending' ? 2000 : false),
    staleTime: 0,
  })
}

export function useStartAccountLogin<A extends HomeAccountAgent>(agent: A, id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    // The device code requested on open can arrive after an API key was accepted. Keep sign-in
    // and cancellation in order for this account, even after closing the dialog.
    scope: { id: accountPath(agent, id) },
    mutationFn: (input: StartLoginBody<A>) => api.post<AccountLoginStatus<A>>(`${accountPath(agent, id)}/login`, input),
    onSuccess: (status) => {
      queryClient.setQueryData(loginKey(agent, id), status)
      // An API key signs in at once: update the list without waiting. A device code only shows a
      // code, so Copilot, which has nothing else, waits for the poll.
      if (ACCOUNT_SOURCES[agent].signIn.includes('apiKey')) refreshAfterSignIn(queryClient, agent)
    },
  })
}

/** Cancels a pending sign-in, or signs a ready account out, through the same route. */
export function useStopAccountLogin(agent: HomeAccountAgent, id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    scope: { id: accountPath(agent, id) },
    mutationFn: () => api.delete<void>(`${accountPath(agent, id)}/login`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: loginKey(agent, id) })
      refreshAfterSignIn(queryClient, agent)
    },
  })
}

/** Relays the loopback address Google redirected to, for a browser that is not the server's. */
export function useAntigravityCallback(id: string) {
  return useMutation({ mutationFn: (url: string) => api.post<void>(`${accountPath('antigravity', id)}/callback`, { url }) })
}

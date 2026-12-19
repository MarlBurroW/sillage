import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { configAccount, type AgentConfig, type AgentKind, type AgentUsage, type UsageResetOutcome, type UsageWindow } from '@sillage/protocol'
import { api } from './api'
import { translate, type MessageKey } from './i18n'

/** `account` identifies an additional Claude account, null for the CLI login. */
const usageKey = (agent: AgentKind, account: string | null) => ['usage', agent, account]

const usagePath = (agent: AgentKind, account: string | null, refresh: boolean) => {
  const params = new URLSearchParams()
  if (account) params.set('account', account)
  if (refresh) params.set('refresh', '1')
  const query = params.toString()
  return `/api/agents/${agent}/usage${query ? `?${query}` : ''}`
}

/**
 * One read through the server's cache, filed where the usage panel looks: opening the panel after
 * the wall read an account shows that figure at once.
 */
export function usageQuery(agent: AgentKind, account: string | null) {
  return { queryKey: usageKey(agent, account), queryFn: () => api.get<AgentUsage>(usagePath(agent, account, false)) }
}

/**
 * Account usage. `staleTime` is zero because the hook mounts only while the panel is open: refetch
 * on every opening. The real cost is server-side (a read starts a CLI process), so cache there;
 * layered caches obscure freshness and make refresh seem ineffective. Keep previous data cached
 * during refetch so reopening shows it immediately. `enabled` serves callers showing usage without
 * an explicit request, such as drafts: probing missing CLIs would only yield errors.
 */
export function useAgentUsage(agent: AgentKind, enabled = true, account: string | null = null) {
  return useQuery({
    ...usageQuery(agent, account),
    enabled,
    staleTime: 0,
    // Usage does not fluctuate abruptly: retry loops would only launch pointless CLI processes.
    retry: false,
  })
}

/** Explicit refetch, bypassing the server cache too. */
export function useRefreshUsage(agent: AgentKind, account: string | null = null) {
  const queryClient = useQueryClient()

  return async () => {
    const fresh = await api.get<AgentUsage>(usagePath(agent, account, true))
    queryClient.setQueryData(usageKey(agent, account), fresh)
  }
}

/**
 * Spends one free quota reset of the account (Codex). Irreversible: callers confirm first. Every
 * usage reading of this CLI is refetched afterwards, since the server dropped its cache.
 */
export function useConsumeUsageReset(agent: AgentKind, account: string | null = null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<{ outcome: UsageResetOutcome; resumed: number }>(`/api/agents/${agent}/usage/reset`, { account }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['usage', agent] }),
  })
}

/** Short names for Claude's quota windows, which the stream and usage read identify by type. */
const WINDOW_LABEL_KEYS: Record<string, MessageKey> = {
  five_hour: 'usage.window.fiveHour',
  seven_day: 'usage.window.sevenDay',
  seven_day_opus: 'usage.window.sevenDayOpus',
  seven_day_sonnet: 'usage.window.sevenDaySonnet',
  seven_day_overage_included: 'usage.window.sevenDayOverageIncluded',
  overage: 'usage.window.overage',
}

/** A window's short name: known Claude types get one, other CLIs already name theirs. */
export function quotaWindowLabel(id: string, label = id): string {
  const key = WINDOW_LABEL_KEYS[id]
  return key ? translate(key) : label
}

/** A window's name on one line: the short form the CLI gives, else the one the interface knows. */
export function shortWindowLabel(window: Pick<UsageWindow, 'id' | 'label' | 'shortLabel'>): string {
  return quotaWindowLabel(window.id, window.shortLabel ?? window.label)
}

/** Most loaded windows first: the figures that decide which account to pick. */
export function busiestWindows(usage: AgentUsage, count = 2): (UsageWindow & { utilization: number })[] {
  return usage.windows
    .filter((window): window is UsageWindow & { utilization: number } => window.utilization !== null)
    .sort((a, b) => b.utilization - a.utilization)
    .slice(0, count)
}

/**
 * Additional account selected by configuration, null for the CLI login. The protocol's own reading:
 * a list of CLIs kept here missed Copilot when it gained accounts, and its sessions showed the
 * host's quota.
 */
export function usageAccountOf(config: AgentConfig | null | undefined): string | null {
  return config ? configAccount(config) : null
}

/**
 * The CLI login's usage for several CLIs at once, read as `useAgentUsage` reads each, with the same
 * keys and cache: the first run puts the CLIs whose plan answers first. Without `probe`, only reads
 * what another screen fetched.
 */
export function useAgentsUsage(agents: readonly AgentKind[], probe = true) {
  return useQueries({
    queries: agents.map((agent) => ({ ...usageQuery(agent, null), staleTime: 0, retry: false, enabled: probe })),
  })
}

/**
 * Usage for several accounts of one CLI at once for comparison before selection. Shares keys and
 * cache with `useAgentUsage`: detailed usage for the selected account does not repeat the read, and
 * server limits still bound probes.
 */
export function useAccountsUsage(agent: AgentKind, accounts: (string | null)[], enabled: boolean) {
  return useQueries({
    queries: accounts.map((account) => ({
      queryKey: usageKey(agent, account),
      queryFn: () => api.get<AgentUsage>(usagePath(agent, account, false)),
      enabled,
      staleTime: 0,
      retry: false,
    })),
  })
}

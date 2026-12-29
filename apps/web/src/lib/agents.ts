import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  NO_CAPABILITIES,
  cliRelease,
  compareCliVersions,
  isAcpAgent,
  type CliInstallStateDto,
  isCompatibleCliVersion,
  staticCapabilities,
  type AgentAvailabilityDto,
  type AgentCapabilities,
  type AgentAvailabilityListDto,
  type AgentEffortDto,
  type AgentInfoDto,
  type AgentKind,
  type AgentModelDto,
  type AgentModelsDto,
  type BuiltinAgent,
} from '@sillage/protocol'
import { useCallback, useMemo } from 'react'
import { translate, translateError, useTranslate, type MessageKey } from './i18n'
import { agentLabel, rememberAgents } from './agent-identities'
import { api } from './api'
import { EFFORT_KEYS } from './effort-labels'
import { useCurrentUser } from './session'
import { useUpdateHiddenAgents, useUserSettings } from './user-settings'
import { queryKeys, isProjectCommandsOf } from './query-keys'

/** How long a screen shows what the server said of its machine before asking again. */
const AVAILABILITY_STALE_MS = 60 * 1000

/**
 * CLI presence and versions on the server machine. Sillage no longer bundles binaries: omit agents
 * whose CLI is missing so users do not discover the absence through a failed first message.
 */
async function readAvailability(client: QueryClient, force = false, signal?: AbortSignal) {
  const previous = client.getQueryData<AgentAvailabilityListDto>(queryKeys.agents.availability())
  const next = await api.get<AgentAvailabilityListDto>(`/api/agents${force ? '?refresh=1' : ''}`, signal)
  rememberAgents(next)
  for (const entry of next.agents) {
    const before = availabilityOf(previous?.agents, entry.agent)
    // An added agent has no path here: its state follows the check that fills its lists.
    if (before && (before.version !== entry.version || before.path !== entry.path || before.custom?.state !== entry.custom?.state ||
      (entry.install.status === 'idle' && (before.install.status === 'running' || before.install.status === 'queued')))) {
      // Invalidate every account, including inactive queries kept for other conversations.
      void client.invalidateQueries({ queryKey: queryKeys.agents.ofAgent(entry.agent) })
      void client.invalidateQueries({ predicate: isProjectCommandsOf(entry.agent) })
    }
  }
  return next
}

export function useAgentAvailability(enabled = true) {
  const client = useQueryClient()
  return useQuery({
    queryKey: queryKeys.agents.availability(),
    queryFn: ({ signal }) => readAvailability(client, false, signal),
    staleTime: AVAILABILITY_STALE_MS,
    enabled,
    refetchInterval: (query) => query.state.data?.agents.some((a) =>
      a.install.status === 'running' || a.install.status === 'queued') ? 2000 : false,
  })
}

/**
 * Whether this CLI is known to be installed and enabled. Usage and model probes wait for it: a
 * disabled or missing CLI could only answer them with a refusal. False while availability loads.
 */
export function useAgentInstalled(agent: AgentKind, enabled = true): boolean {
  const { data } = useAgentAvailability(enabled)
  return availabilityOf(data?.agents, agent)?.installed === true
}

/**
 * The entry of `agent` in an availability list (`/api/agents`, or a list filtered from it), or
 * undefined: the list is still loading, or the server does not list that CLI. Generic over the
 * entry so a list carrying only part of it (`capabilitiesOf`) reads the same way.
 */
export function availabilityOf<T extends { agent: AgentKind }>(
  list: readonly T[] | undefined,
  agent: AgentKind | null | undefined,
): T | undefined {
  return agent ? list?.find((entry) => entry.agent === agent) : undefined
}

/** A built-in CLI in an availability list: Sillage targets a version of each. */
export type BuiltinAvailability = AgentAvailabilityDto & { agent: BuiltinAgent; preferredVersion: string }

/**
 * The CLIs Sillage ships an adapter for, among those a server lists: only they are installed from
 * here, hidden while missing, or able to hold a conversation that promises not to write.
 */
export function builtinEntries(agents: readonly AgentAvailabilityDto[] | undefined): BuiltinAvailability[] {
  return (agents ?? []).filter((entry): entry is BuiltinAvailability => !isAcpAgent(entry.agent))
}

export function useRefreshAgentAvailability() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => readAvailability(client, true),
    onSuccess: (data) => client.setQueryData(queryKeys.agents.availability(), data),
  })
}

/**
 * Capabilities of `agent` in a `/api/agents` list: what the server serves, field by field over the
 * protocol's static row. A server older than the field, or one that has not answered yet, leaves
 * the static row; a field added since takes the row's value.
 */
export function capabilitiesOf(
  agents: readonly { agent: AgentKind; capabilities?: Partial<AgentCapabilities> }[] | undefined,
  agent: AgentKind | null | undefined,
): AgentCapabilities {
  if (!agent) return NO_CAPABILITIES
  const known = staticCapabilities(agent)
  const served = availabilityOf(agents, agent)?.capabilities
  return served ? { ...known, ...served } : known
}

/**
 * What a CLI can do on this server, for a screen deciding what to offer: the installed release
 * decides (OpenCode 1.x answers no side question, Copilot steers from 1.0.125), which only the
 * server knows. Each screen keeps its own presentation. `null` (a conversation still loading)
 * offers nothing.
 */
export function useAgentCapabilities(agent: AgentKind | null | undefined): AgentCapabilities {
  const { data } = useAgentAvailability()
  return useMemo(() => capabilitiesOf(data?.agents, agent), [data, agent])
}

/** Only older releases need updates. Newer or unknown versions are never labelled out of date. */
export function cliNeedsUpdate(entry: AgentAvailabilityDto): boolean {
  return entry.enabled && entry.installed && entry.version !== null && entry.preferredVersion !== null &&
    (compareCliVersions(entry.version, entry.preferredVersion) ?? 0) < 0
}

/**
 * Mounted with navigation so version checks also run when users never open settings. Every account
 * reads the list, though only an administrator updates: it names the agents added to this server,
 * which any screen may show (`rememberAgents`).
 */
export function useCliUpdateNotice(): boolean {
  const { data: user } = useCurrentUser()
  const { data } = useAgentAvailability(Boolean(user))
  return user?.isAdmin === true && (data?.agents.some(cliNeedsUpdate) ?? false)
}

/** The accepted state enables polling even when installation finishes before the first GET. */
function useInstallAgent() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (agent: AgentKind) => api.post<CliInstallStateDto>(`/api/agents/${agent}/install`, {}),
    onSuccess: (install, agent) => client.setQueryData<AgentAvailabilityListDto>(queryKeys.agents.availability(), (data) =>
      data && ({ ...data, agents: data.agents.map((entry) => entry.agent === agent ? { ...entry, install } : entry) })),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.agents.availability() }),
  })
}

export function useCancelAgentInstall() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (agent: AgentKind) => api.delete(`/api/agents/${agent}/install`),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.agents.availability() }),
  })
}

/**
 * Whether installing `entry` can be offered: to an administrator, the only one who changes what the
 * machine runs, while the CLI is missing, not disabled and installable by Sillage. The new
 * conversation page's install row and the CLI page's « offer to install » switch go by the same rule.
 */
export function installOffered(entry: AgentAvailabilityDto | undefined, isAdmin: boolean): boolean {
  return isAdmin && entry !== undefined && !entry.installed && entry.reason !== 'disabled' && entry.installable !== false
}

/**
 * CLI installation model for screens: availability, progress, display text, and action. Shared by
 * the draft page and onboarding; each places its button and text independently. `label` is the CLI
 * display name already known by the screen.
 */
export function useAgentInstall(entry: AgentAvailabilityDto | undefined, label: string) {
  const t = useTranslate()
  const install = useInstallAgent()
  const { data: user } = useCurrentUser()
  const state = entry?.install
  const running = state?.status === 'running'
  const queued = state?.status === 'queued'
  // Another administrator may complete the update after this browser's request failed.
  const requestFailed = install.isError && !running && !queued && entry?.version !== entry?.preferredVersion
  const failed = state?.status === 'failed' || requestFailed
  return {
    /** True when installation can be offered: the CLI is missing and has not been disabled. */
    offered: installOffered(entry, user?.isAdmin === true),
    running,
    queued,
    failed,
    /** Current situation: installation progress, failure reason, or absence. */
    status: running
      ? t('agent.install.running', { label, version: state.version })
      : queued
        ? t(state.reason === 'sessions' ? 'cliUpdates.waitingSessions' : 'cliUpdates.waitingInstall')
        : requestFailed
          ? install.error.message
          : state?.status === 'failed'
            ? translateError(state.code ?? 'cli_install_failed', state.error, state.params)
            : t('agent.install.missing', { label }),
    /** Button label: install the target version or retry. */
    action: failed ? t('agent.install.retry') : t('agent.install.action', { version: entry?.preferredVersion ?? '' }),
    busy: running || queued || install.isPending,
    /**
     * Installation progress for `AgentInstallProgress`, null otherwise. Set an empty starting state
     * immediately on click, before the server reply, so the button responds during the round trip.
     */
    progress: running
      ? { startedAt: state.startedAt, fetched: state.fetched, current: state.current }
      : install.isPending
        ? { startedAt: Date.now(), fetched: 0, current: null }
        : null,
    start: () => {
      if (entry) install.mutate(entry.agent)
    },
  }
}

/**
 * CLIs hidden by this account while missing, with actions to hide one or restore all. Installed
 * CLIs are never hidden: the preference only hides installation prompts; see `hiddenAgent`.
 */
export function useHiddenAgents() {
  const { data: settings } = useUserSettings()
  const update = useUpdateHiddenAgents()
  const hidden = useMemo(() => settings?.hiddenAgents ?? [], [settings?.hiddenAgents])
  return {
    hidden,
    hide: (agent: BuiltinAgent) => update.mutate([...hidden, agent]),
    show: (agent: BuiltinAgent) => update.mutate(hidden.filter((entry) => entry !== agent)),
    reveal: () => update.mutate([]),
    pending: update.isPending,
  }
}

/** A CLI to omit: hidden by the account and still missing. */
export function hiddenAgent(entry: BuiltinAvailability, hidden: BuiltinAgent[]): boolean {
  return !entry.installed && hidden.includes(entry.agent)
}

/** Displayable reason why an agent cannot be selected, or null when selectable. */
export function unavailableReason(entry: AgentAvailabilityDto | undefined): string | null {
  if (!entry || entry.installed) return null
  // Its command stays between administrators: a member reads that it is off or missing, not where it was sought.
  if (entry.custom) return translate(entry.custom.state === 'disabled' ? 'error.agent_disabled' : 'error.agent_not_installed', { agent: entry.custom.label })
  switch (entry.reason) {
    case 'disabled':
      return translate('agent.unavailable.disabled')
    case 'not_executable':
      return translate('agent.unavailable.notExecutable', { binary: entry.binary })
    default:
      return translate('agent.unavailable.notOnPath', { binary: entry.binary })
  }
}

/**
 * Difference between installed and Sillage-targeted versions, displayed as a warning. Null when
 * compatible or incomparable. Does not block selection or disable cards: report the mismatch and
 * keep offering target-version installation alongside.
 */
export function versionMismatch(entry: AgentAvailabilityDto | undefined): string | null {
  if (!entry?.installed || !entry.version) return null
  const release = cliRelease(entry.agent)
  // `null` means unreadable, with nothing to report: only a confirmed false warrants a warning.
  if (!release || isCompatibleCliVersion(release, entry.version) !== false) return null
  return translate('agent.version.mismatch', { installed: entry.version, preferred: release.version })
}

/**
 * Why a conversation cannot start with `agent`, or null: it can, or the list is still loading. The
 * list is whole: an agent it lacks was removed, or never was on this server (an old link).
 */
export function startRefusal(list: AgentAvailabilityListDto | undefined, agent: AgentKind): string | null {
  const entry = availabilityOf(list?.agents, agent)
  if (!list || entry) return unavailableReason(entry)
  const removed = availabilityOf(list.retired, agent)
  return translate(removed ? 'error.agent_removed' : 'error.agent_not_found', { agent: agentLabel(agent) })
}

/**
 * What the last check of an added agent found against using it, null otherwise. Like a version
 * mismatch it blocks nothing: only a session gives the real answer.
 */
export function checkWarning(entry: AgentAvailabilityDto | undefined): string | null {
  switch (entry?.custom?.state) {
    case 'sign_in_required':
      return translate('error.acp_sign_in_required', { agent: entry.custom.label })
    case 'check_failed':
      return translate('error.acp_start_failed', { agent: entry.custom.label })
    default:
      return null
  }
}

/**
 * What a conversation, or a saved setting, knows of its own agent: the reason it takes no message,
 * and whether its lists can be asked for. An agent an administrator added can be turned off or
 * removed while they stay, and would only refuse; a built-in CLI answers for itself.
 */
export function useConversationAgent(agent: AgentKind | undefined): { refusal: string | null; usable: boolean } {
  const { data, dataUpdatedAt } = useAgentAvailability()
  if (!agent || !isAcpAgent(agent)) return { refusal: null, usable: agent !== undefined }
  // The list revived by local-store has timestamp zero. It can name an agent disabled since the last visit.
  return { refusal: startRefusal(data, agent), usable: dataUpdatedAt > 0 && availabilityOf(data?.agents, agent)?.installed === true }
}

const modelsPath = (agent: AgentKind, account: string | null, refresh: boolean) => {
  const params = new URLSearchParams()
  if (account) params.set('account', account)
  if (refresh) params.set('refresh', '1')
  const query = params.toString()
  return `/api/agents/${agent}/models${query ? `?${query}` : ''}`
}

/**
 * Models declared by the installed CLI in the protocol's shared format. Nothing is hardcoded:
 * updating the CLI exposes new models without changing Sillage.
 */
export function useAgentModels(agent: AgentKind, enabled = true, account: string | null = null) {
  return useQuery(agentModelsQuery(agent, enabled, account))
}

/**
 * Sub-agents a message may @-mention: OpenCode reads `@explore` as a request to delegate, and
 * Sillage records which agent the text names. Other CLIs get none, so `@` stays a file mention.
 * Shares the model catalog's cache: no extra probe.
 */
export function useMentionableAgents(agent: AgentKind, enabled = true): AgentInfoDto[] {
  const { data } = useAgentModels(agent, enabled && agent === 'opencode')
  return agent === 'opencode' ? (data?.agents ?? NO_AGENTS) : NO_AGENTS
}
const NO_AGENTS: AgentInfoDto[] = []

/**
 * The catalog query itself, for screens reading several catalogs at once (a benchmark lineup
 * sorts by price across CLIs and accounts): same key and options, so they share one cache.
 */
export function agentModelsQuery(agent: AgentKind, enabled = true, account: string | null = null) {
  return {
    queryKey: queryKeys.agents.models(agent, account),
    queryFn: () => api.get<AgentModelsDto>(modelsPath(agent, account, false)),
    // The probe starts a CLI: do not rerun it on every composer mount or for conversations using another agent.
    // An added agent starts nothing here: the server answers what its last check read, which any check changes.
    staleTime: isAcpAgent(agent) ? AVAILABILITY_STALE_MS : 60 * 60 * 1000,
    retry: false,
    enabled,
  }
}

/**
 * Explicit refetch bypassing the server cache too: a login or plan change does not wait an hour.
 * Stable per CLI and account: the composer's settings are built from it, and a new function on
 * each render rebuilt every category on each keystroke and streamed beat.
 */
export function useRefreshAgentModels(agent: AgentKind, account: string | null = null) {
  const queryClient = useQueryClient()
  return useCallback(async () => {
    try {
      const fresh = await api.get<AgentModelsDto>(modelsPath(agent, account, true))
      queryClient.setQueryData(queryKeys.agents.models(agent, account), fresh)
    } finally {
      // For an added agent this was a check, and what it found, a failure included, is its state.
      if (isAcpAgent(agent)) void queryClient.invalidateQueries({ queryKey: queryKeys.agents.availability() })
    }
  }, [queryClient, agent, account])
}

/**
 * Catalog entry matching a saved model. Try the exact value first, then models still accepted under
 * former names: `opus[1m]`, removed from the Claude Code 2.1.282 selector once Opus gained a
 * default million-token context, or `claude-fable-5-1`, listed as `fable` in 2.1.291. Without this
 * fallback, older conversations lost effort, speed, and Ultracode settings. Exclude the default
 * entry from the last-resort match: it points to the same model as an alias but follows future CLI
 * default changes.
 */
export function catalogModel(models: AgentModelDto[] | undefined, value: string): AgentModelDto | undefined {
  if (!models) return undefined
  const exact = models.find((model) => model.value === value)
  if (exact) return exact
  const bare = value.replace(/\[1m\]$/i, '')
  return (
    models.find((model) => model.value === bare) ??
    models.find((model) => !model.isDefault && model.hint === bare)
  )
}

/**
 * Effort levels of the selected model. Some models, such as Haiku, have none: offering a setting
 * with no effect would mislead users.
 */
export function effortsFor(models: AgentModelDto[] | undefined, value: string): AgentEffortDto[] {
  return catalogModel(models, value)?.efforts ?? []
}

/** Levels shared by the three CLIs; opencode-specific variants retain their names. */
/**
 * Effort-level label in the UI language. The server does not know that language: it sends the value
 * and an English label (Claude) or raw value (Codex, opencode), used only as fallback for unknown
 * levels.
 */
export function effortLabel(t: (key: MessageKey) => string, effort: AgentEffortDto): string {
  const key = EFFORT_KEYS[effort.value]
  return key ? t(key) : effort.label
}

/**
 * Whether the selected model supports fast mode. False for unknown models: enabling it would
 * silently switch the CLI to Opus, which this setting must prevent.
 */
export function supportsFastMode(models: AgentModelDto[] | undefined, value: string): boolean {
  return catalogModel(models, value)?.supportsFastMode === true
}

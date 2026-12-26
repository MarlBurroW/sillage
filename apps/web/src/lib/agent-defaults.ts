import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { agentDefaultOf, defaultConfigFor, type AgentConfig, type AgentKind, type McpServer, type UserSettingsDto } from '@sillage/protocol'
import { api } from './api'
import { useMcpServers } from './mcp'
import { useProjects } from './projects'
import { useUserSettings } from './user-settings'
import { queryKeys } from './query-keys'

/**
 * Account CLI defaults saved from a composer: the settings panel's button, and the offer made
 * once per CLI after a first session sent with tuned settings. The settings page edits the same
 * record (`agentDefaults`); this is only another door to it.
 */

/**
 * What of a session's settings may become an account default. Extra directories and project MCP
 * servers belong to one project and would follow the account into unrelated ones; the server
 * clears directories too, this keeps the comparison honest before the round trip.
 */
export function defaultableConfig(config: AgentConfig, servers: McpServer[] | undefined): AgentConfig {
  const global = servers ? new Set(servers.filter((server) => server.projectId === null).map((server) => server.id)) : null
  return {
    ...config,
    additionalDirectories: [],
    mcpServers: global ? config.mcpServers.filter((id) => global.has(id)) : config.mcpServers,
  } as AgentConfig
}

/** Same settings, whatever the key order the schema or a spread left them in. */
export function sameConfig(a: AgentConfig, b: AgentConfig): boolean {
  return stable(a) === stable(b)
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([x], [y]) => x.localeCompare(y)))
      : entry)
}

/** Writes one CLI's defaults, and optionally records the offer as answered, in one request. */
function useSaveAgentDefault() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { agentDefault?: AgentConfig; agentDefaultsOffered?: AgentKind[] }) =>
      api.patch<UserSettingsDto>('/api/me/settings', body),
    onMutate: async (body) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) {
        queryClient.setQueryData<UserSettingsDto>(queryKeys.userSettings.root(), {
          ...previous,
          ...(body.agentDefault ? { agentDefaults: { ...previous.agentDefaults, [body.agentDefault.agent]: body.agentDefault } } : {}),
          ...(body.agentDefaultsOffered ? { agentDefaultsOffered: body.agentDefaultsOffered } : {}),
        })
      }
      return { previous }
    },
    onError: (_error, _body, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

interface AgentDefaultState {
  /** Settings loaded: before that, nothing can tell whether the session differs. */
  ready: boolean
  /** The session's settings are already this CLI's account defaults. */
  isDefault: boolean
  /** This project starts the CLI from its own preset, which account defaults do not change. */
  projectOverride: boolean
  saving: boolean
  failed: boolean
  save: () => void
}

/** Whether a composer's settings are its CLI's account defaults, and how to make them so. */
export function useAgentDefault(config: AgentConfig, projectId: string | null | undefined): AgentDefaultState {
  const { data: settings } = useUserSettings()
  const { data: projects } = useProjects()
  const { data: mcp } = useMcpServers()
  const save = useSaveAgentDefault()
  const candidate = defaultableConfig(config, mcp?.servers)
  const stored = settings?.agentDefaults[config.agent] ?? defaultConfigFor(config.agent)
  const project = projectId ? projects?.find((entry) => entry.id === projectId) : undefined
  return {
    ready: settings !== undefined,
    isDefault: settings !== undefined && sameConfig(candidate, defaultableConfig(stored, mcp?.servers)),
    projectOverride: Boolean(project?.defaultConfig[config.agent]),
    saving: save.isPending,
    failed: save.isError,
    save: () => save.mutate({ agentDefault: candidate }),
  }
}

/**
 * Offers waiting in a conversation just created from a draft. In memory: the offer concerns the
 * moment a first session starts, and coming back to it after a reload would ask out of context.
 */
const offers = new Map<string, AgentConfig>()
const listeners = new Set<() => void>()
const emit = () => { for (const listener of listeners) listener() }

/**
 * Called when a draft becomes a conversation. Offers only when the user tuned something the
 * account defaults would not have given, the CLI was never offered, and no project preset would
 * make the saved defaults pointless here.
 */
export function offerAgentDefault(
  conversationId: string,
  config: AgentConfig,
  settings: UserSettingsDto | undefined,
  projectOverride: boolean,
  servers: McpServer[] | undefined,
): void {
  if (!settings || projectOverride || settings.agentDefaultsOffered.includes(config.agent)) return
  const candidate = defaultableConfig(config, servers)
  if (sameConfig(candidate, defaultableConfig(agentDefaultOf(settings.agentDefaults, config.agent), servers))) return
  offers.set(conversationId, candidate)
  emit()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

interface AgentDefaultOffer {
  agent: AgentKind
  saving: boolean
  accept: () => void
  decline: () => void
}

/** The offer pending in this conversation, if any; either answer closes it for that CLI for good. */
export function useAgentDefaultOffer(conversationId: string): AgentDefaultOffer | null {
  const config = useSyncExternalStore(subscribe, () => offers.get(conversationId) ?? null)
  const { data: settings } = useUserSettings()
  const save = useSaveAgentDefault()
  if (!config) return null
  const answered = (accepted: boolean) => {
    const offered = [...new Set([...(settings?.agentDefaultsOffered ?? []), config.agent])]
    save.mutate(
      { agentDefaultsOffered: offered, ...(accepted ? { agentDefault: config } : {}) },
      // Kept on failure: the question stays where it was asked, and the user may try again.
      { onSuccess: () => { offers.delete(conversationId); emit() } },
    )
    if (!accepted) { offers.delete(conversationId); emit() }
  }
  return {
    agent: config.agent,
    saving: save.isPending,
    accept: () => answered(true),
    decline: () => answered(false),
  }
}

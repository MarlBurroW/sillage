import { useCliSignInLabel } from '../../lib/account-name'
import { cloneElement, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { builtinRow, configAccount, DEFAULT_CLI_OPTIONS, isAcpConfig, resolveModel, type AcpOption, type AgentConfig, type AgentConfigOf, type BuiltinAgent, type McpServerStatus } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { useAgentModels, useRefreshAgentModels } from '../../lib/agents'
import { useClaudeSandboxSupport, useRefreshClaudeSandboxSupport } from '../../lib/claude-sandbox'
import { isExtraAccountAgent, useAgentAccounts, useCatalogAccount } from '../../lib/agent-accounts'
import { serversForProject, useMcpServers } from '../../lib/mcp'
import { useCurrentUser } from '../../lib/session'
import { useSkillLibrary } from '../../lib/skill-library'
import type { ModelStandIn } from '../../lib/model-fallback'
import { useTranslate } from '../../lib/i18n'
import { useUpdateCliOptions, useUserSettings } from '../../lib/user-settings'
import type { SettingChoice, SettingGroup, SummarySegment } from './ComposerSettings'
import { McpControl, type McpControlProps } from './McpControl'
import { acpSettings } from './cli-settings/acp'
import { antigravitySettings } from './cli-settings/antigravity'
import { claudeSettings } from './cli-settings/claude'
import { codexSettings } from './cli-settings/codex'
import { copilotSettings } from './cli-settings/copilot'
import { grokSettings } from './cli-settings/grok'
import { opencodeSettings } from './cli-settings/opencode'
import {
  CLI_DEFAULT_CHOICE,
  effortChoices,
  modelChoices,
  type SettingsContext,
  type SettingsModel,
} from './cli-settings/shared'

export { appliedPermissionLabel } from './cli-settings/claude'
export { contextMeta } from './cli-settings/shared'

/**
 * Agent configuration settings as option categories. Shared by conversation composers and account
 * defaults for future conversations: both ask the same questions of the same object, so duplicating
 * permission modes or sentinel handling would guarantee divergence. Produces data rather than
 * layout: composers stack a flat panel while settings expand categories. Only MCP controls arrive
 * rendered because they are not single-choice lists.
 */

/**
 * Each CLI's settings, one row per CLI in `cli-settings/`. Exhaustive: a CLI added to `BuiltinAgent`
 * fails compilation here until it has its row, where an if/else chain left it without settings.
 */
const CLI_SETTINGS: { [K in BuiltinAgent]: (ctx: SettingsContext<AgentConfigOf<K>>) => SettingsModel } = {
  claude: claudeSettings,
  codex: codexSettings,
  opencode: opencodeSettings,
  grok: grokSettings,
  antigravity: antigravitySettings,
  copilot: copilotSettings,
}

/** Null for a CLI a newer server knows but this build does not: it has no row to show. */
function settingsFor(ctx: SettingsContext<AgentConfig>): SettingsModel | null {
  const { config } = ctx
  if (isAcpConfig(config)) return acpSettings({ ...ctx, config })
  // TypeScript cannot tie the row to the configuration's own CLI; the mapped type above does.
  const rows = CLI_SETTINGS as Record<BuiltinAgent, (ctx: SettingsContext<AgentConfig>) => SettingsModel>
  return builtinRow(rows, config.agent)?.(ctx) ?? null
}

export interface AgentSettings {
  /** Categories in expected adjustment order. */
  groups: SettingGroup[]
  /** Full-access advertised values and permission states that must remain visible. */
  summary: SummarySegment[]
  /** Rendered MCP servers and strict isolation controls. */
  mcp: ReactElement<McpControlProps> | null
  /** The same MCP controls expanded in the composer's full view. */
  mcpPanel: ReactElement<McpControlProps> | null
  /** When the CLI does not respond, model choices reduce to the saved setting. */
  catalogError: Error | null
  /** Rereads the catalog past the server cache, offered next to the unavailable notice. */
  refreshCatalog: () => void
  catalogRefreshing: boolean
}

interface AgentSettingsParams {
  config: AgentConfig
  onConfigChange: (config: AgentConfig) => void
  /**
   * Configuration actually running in the CLI, null before startup or outside an active
   * conversation. Differences from config represent selected settings awaiting restart because live
   * adoption failed.
   */
  appliedConfig?: AgentConfig | null
  /** The model answering in place of the configured one (`useModelStandIn`). */
  modelStandIn?: ModelStandIn | null
  /**
   * What the conversation's own session offers, for an added agent. Absent in a draft and until the
   * session said so, where the lists of its last check stand in.
   */
  agentOptions?: AcpOption[]
  /**
   * MCP inventory reported by the running session. Absent outside started conversations, where
   * controls fall back to configured state.
   */
  mcpInventory?: McpServerStatus[]
  disabled?: boolean
  /** False skips the model probe: a draft whose CLI is disabled, missing or not yet known gets only a refusal back. */
  probeModels?: boolean
  /** Scopes the registry to this project's servers plus instance-wide ones; null for personal discussions. */
  projectId?: string | null
}

/** Stable references: a default array literal would retrigger control rendering. */
const NO_INVENTORY: McpServerStatus[] = []
const NO_GROUPS: SettingGroup[] = []
const NO_SUMMARY: SummarySegment[] = []

/**
 * The models of the chosen CLI, read again on demand, and what is wrong when they cannot be: said by
 * whoever shows the settings, or by the page around them.
 */
export function useModelCatalog({ config, agentOptions, probeModels = true }: Pick<AgentSettingsParams, 'config' | 'agentOptions' | 'probeModels'>) {
  const account = useCatalogAccount(config.agent, configAccount(config))
  // Probe only the selected agent: each probe starts its corresponding server-side CLI. Codex and
  // Antigravity list the models of the signed-in plan, so the chosen account selects the catalog.
  const { data: catalog, error, isFetching } = useAgentModels(config.agent, probeModels, account)
  // A list that lags a login or plan change should not wait an hour of cache: the model panel can reread it.
  const refetch = useRefreshAgentModels(config.agent, account)
  const [refreshing, setRefreshing] = useState(false)
  const refresh = useCallback(() => {
    setRefreshing(true)
    void refetch().catch(() => undefined).finally(() => setRefreshing(false))
  }, [refetch])
  // What its session offers replaces the list of an added agent, and one that is off or gone is not asked for it.
  const listMatters = !isAcpConfig(config) || (probeModels && !agentOptions)
  return {
    catalog,
    // Lost by the network, the list is asked for again as soon as the server is back: nothing to say yet.
    error: listMatters && !(error instanceof TypeError && isFetching) ? error : null,
    refresh,
    refreshing: refreshing || isFetching,
  }
}

// Keep the latest editor behind a stable callback. Typing in the message field should never
// rebuild the CLI's settings or a catalog of thousands of models.
export function useSettingHandler<Args extends unknown[]>(handler: (...args: Args) => void) {
  const latest = useRef(handler)
  useLayoutEffect(() => { latest.current = handler })
  return useCallback((...args: Args) => latest.current(...args), [])
}

export function useAgentSettings({
  config,
  onConfigChange,
  appliedConfig = null,
  modelStandIn = null,
  agentOptions,
  mcpInventory = NO_INVENTORY,
  disabled = false,
  probeModels = true,
  projectId = null,
}: AgentSettingsParams): AgentSettings {
  const t = useTranslate()
  /**
   * Additional accounts of this CLI for this Sillage account. Show the category only when there is
   * a choice; otherwise CLI login is implicit.
   */
  const { summaries: accountList } = useAgentAccounts(isExtraAccountAgent(config.agent) ? config.agent : null)
  const { catalog, error: catalogError, refresh: refreshCatalog, refreshing: catalogRefreshing } = useModelCatalog({ config, agentOptions, probeModels })
  const catalogRefresh = useMemo(() => ({ run: refreshCatalog, busy: catalogRefreshing }), [refreshCatalog, catalogRefreshing])

  const change = useSettingHandler(onConfigChange)

  const isAdmin = useCurrentUser().data?.isAdmin === true

  // The registry is instance-wide: React Query caches it instead of requesting for each opened conversation.
  const mcpRegistry = useMcpServers().data
  // Omit when the instance disables the library: ineffective settings should not occupy the panel,
  // like Sillage MCP.
  const libraryAvailable = useSkillLibrary(null).data?.enabled === true
  const mcpServers = useMemo(() => serversForProject(mcpRegistry?.servers ?? [], projectId), [mcpRegistry, projectId])
  // False until the query responds, like an instance without the server: appear when the registry
  // loads rather than briefly showing and disappearing under the pointer.
  const sillageAvailable = mcpRegistry?.sillageServer === true

  const cliSignIn = useCliSignInLabel(config.agent)
  const accountOptions = useMemo(() => accountChoices(config, accountList, cliSignIn, t), [accountList, config, cliSignIn, t])

  // Only a configuration with a Bash sandbox setting (Claude's) asks whether the host can run one.
  const sandboxSupport = useClaudeSandboxSupport('bashSandbox' in config)
  const { mutate: recheckSandbox, isPending: recheckingSandbox } = useRefreshClaudeSandboxSupport()
  const { data: sandboxData, isPending: sandboxPending, isFetching: sandboxFetching } = sandboxSupport
  const bashSandbox = useMemo(
    () => ({
      support: sandboxData,
      checking: sandboxPending,
      refresh: { run: () => recheckSandbox(), busy: recheckingSandbox || sandboxFetching },
    }),
    [sandboxData, sandboxPending, sandboxFetching, recheckSandbox, recheckingSandbox],
  )

  const { data: userSettings } = useUserSettings()
  const { mutate: updateCliOptions, isPending: savingCliOptions, error: cliOptionsError } = useUpdateCliOptions()
  const neverAsked = userSettings?.cliOptions.claude.neverAskInBypass
  const neverAsk = useMemo(
    () => ({
      checked: neverAsked ?? DEFAULT_CLI_OPTIONS.claude.neverAskInBypass,
      disabled: neverAsked === undefined || savingCliOptions,
      error: cliOptionsError?.message ?? null,
      change: (neverAskInBypass: boolean) => updateCliOptions({ claude: { neverAskInBypass } }),
    }),
    [neverAsked, savingCliOptions, cliOptionsError, updateCliOptions],
  )

  return useMemo(() => buildComposerSettings({
    config, applied: appliedConfig, modelStandIn, change, t, catalog, agentOptions, accountOptions, libraryAvailable, catalogRefresh,
    isAdmin, bashSandbox, neverAsk, catalogError, mcpServers, mcpInventory, sillageAvailable, disabled,
  }), [config, appliedConfig, modelStandIn, change, t, catalog, agentOptions, accountOptions, libraryAvailable, catalogRefresh,
    isAdmin, bashSandbox, neverAsk, catalogError, mcpServers, mcpInventory, sillageAvailable, disabled])
}

export function accountChoices(
  config: AgentConfig,
  accountList: readonly { id: string; label: string; ready: boolean }[] | undefined,
  cliSignIn: string,
  t: SettingsContext<AgentConfig>['t'],
): SettingChoice<string>[] {
  if (!isExtraAccountAgent(config.agent)) return []
  const chosen = configAccount(config)
  // Only connected accounts are selectable because empty homes would reject turns.
  const accounts = (accountList ?? []).filter((account) => account.ready)
  if (accounts.length === 0 && !chosen) return []
  const known: SettingChoice<string>[] = [
    { value: CLI_DEFAULT_CHOICE, label: cliSignIn, hint: t('composer.account.cli.hint', { cli: agentLabel(config.agent) }) },
    ...accounts.map((account) => ({ value: account.id, label: account.label })),
  ]
  // For deleted accounts still referenced by conversations, the server falls back to CLI login;
  // explain that rather than showing an empty selector.
  if (chosen && !accounts.some((account) => account.id === chosen)) {
    // Not deleted before the list says so: it is still being read, and its name comes with it.
    known.push(accountList ? { value: chosen, label: t('composer.account.missing'), hint: t('composer.select.saved') } : { value: chosen, label: t('composer.skills.loading') })
  }
  return known
}

/** The local hooks and the linked-machine adapter supply this same host-specific input.
 * No setting builder can implicitly read a credential, model or permission from this browser. */
type ComposerEnvironment = Omit<SettingsContext<AgentConfig>, 'modelOptions' | 'effortOptions' | 'resolvedModel'> & {
  mcpServers: McpControlProps['servers']
  mcpInventory?: McpServerStatus[]
  sillageAvailable: boolean
  disabled: boolean
  remote?: boolean
  catalogError: Error | null
}

export function buildComposerSettings({
  mcpServers, mcpInventory = NO_INVENTORY, sillageAvailable, disabled, remote, catalogError, ...ctx
}: ComposerEnvironment): AgentSettings {
  const { config, change, catalog, catalogRefresh, t } = ctx
  const resolvedModel = resolveModel(config, catalog)
  const model = settingsFor({
    ...ctx,
    applied: ctx.applied?.agent === config.agent ? ctx.applied : null,
    resolvedModel,
    modelOptions: modelChoices(catalog, config.model, t),
    effortOptions: effortChoices(catalog, config, resolvedModel, t),
  })
  const strict = model?.strictMcp
  const mcp: AgentSettings['mcp'] = model ? (
    <McpControl
      remote={remote}
      servers={mcpServers}
      inventory={mcpInventory}
      selected={config.mcpServers}
      onSelectedChange={(ids) => change({ ...config, mcpServers: ids })}
      sillage={sillageAvailable ? config.sillageMcp : null}
      onSillageChange={(sillageMcp) => change({ ...config, sillageMcp })}
      strict={strict?.value ?? null}
      onStrictChange={strict?.onChange ?? (() => {})}
      unconfirmed={model.mcpUnconfirmed}
      disabled={disabled}
    />
  ) : null
  return {
    groups: model?.groups ?? NO_GROUPS,
    summary: model?.summary ?? NO_SUMMARY,
    mcp, mcpPanel: mcp ? cloneElement(mcp, { presentation: 'panel' }) : null,
    catalogError, refreshCatalog: catalogRefresh.run, catalogRefreshing: catalogRefresh.busy,
  }
}

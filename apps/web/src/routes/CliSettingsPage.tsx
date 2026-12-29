import { useQueryClient } from '@tanstack/react-query'
import { useEffect, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { builtinRow, type AgentKind, type BuiltinAgent, type CliSettingsTab } from '@sillage/protocol'
import { AgentIcon } from '../components/AgentIcon'
import { AgentStateBadge } from '../components/acp-agents/AgentList'
import { ClaudeAccountsTab } from '../components/cli-settings/ClaudeAccountsTab'
import { cliStatusKey } from '../components/cli-settings/CliVersion'
import { DefaultsTab } from '../components/cli-settings/DefaultsTab'
import { GeneralTab, MissingCliPage } from '../components/cli-settings/GeneralTab'
import { HomeAccountsTab } from '../components/cli-settings/HomeAccountsTab'
import { OpencodeAdminOnly, OpencodeEndpointsTab, OpencodeModelsTab, OpencodeProvidersTab } from '../components/cli-settings/OpencodeProvidersTabs'
import { PageNotFound } from '../components/PageLoading'
import { SettingsHeader } from '../components/settings/SettingsKit'
import { Badge, Tabs } from '../components/ui'
import { agentLabel, agentMeta } from '../lib/agent-identities'
import { availabilityOf, builtinEntries, cliNeedsUpdate, startRefusal, useAgentAvailability } from '../lib/agents'
import { OTHER_AGENTS_PATH, useAcpAgents } from '../lib/acp-agents'
import { CLI_PAGE_LAYOUT, cliSettingsTabs } from '../lib/cli-settings'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { queryKeys } from '../lib/query-keys'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Everything that belongs to one CLI, on one page: the CLI itself (General), what its new
 * conversations start with (Defaults) and who it signs in as (Accounts; for OpenCode, the model
 * providers, with their endpoints and models). An agent an administrator added has the first two,
 * and the first one between administrators. One entry per CLI in the settings list replaced
 * one page per kind of setting, each with a CLI picker or a row per CLI.
 *
 * Tabs live in `?section=`, like the voice and instructions pages: a notification or a composer
 * link opens the right one, and switching tabs replaces the history entry instead of stacking.
 */
export function CliSettingsPage({ agent }: { agent: AgentKind }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const [params, setParams] = useSearchParams()
  const { data } = useAgentAvailability()
  const listed = availabilityOf(data?.agents, agent)
  const custom = listed?.custom
  const layout = builtinRow(CLI_PAGE_LAYOUT, agent)
  // What everyone reads may be a minute old, and a failure in a conversation leads here: the header
  // tells an administrator the same state as the tab below.
  const { data: added } = useAcpAgents(isAdmin && !layout)
  const own = added?.agents.find(({ key }) => key === agent)
  const state = own?.state ?? custom?.state
  // Added or removed by somebody else: once what everyone reads says so too, the page does.
  const client = useQueryClient()
  const outdated = data !== undefined && added !== undefined && !layout && Boolean(custom) !== Boolean(own)
  useEffect(() => { if (outdated) void client.invalidateQueries({ queryKey: queryKeys.agents.availability() }) }, [outdated, client])
  const entry = availabilityOf(builtinEntries(data?.agents), agent)
  const tabs = cliSettingsTabs(agent, isAdmin)
  const tab = tabs.find((value) => value === params.get('section')) ?? tabs[0]

  // The header says at a glance whether the CLI is there and which version runs; the badge only
  // when something needs doing, since every other state is the normal one.
  const description = [
    agentMeta(agent).vendor,
    listed?.installed && listed.version ? t('cliSettings.header.version', { version: listed.version }) : null,
  ].filter(Boolean).join(' · ')
  const attention = entry !== undefined && (!entry.installed || !entry.enabled || cliNeedsUpdate(entry)) ? entry : null
  const missing = !phone && entry && entry.enabled && !entry.installed ? entry : null
  // On larger screens the page of a missing CLI says it once, in its middle.
  const badge = missing ? undefined : attention ? <Badge tone={cliNeedsUpdate(attention) ? 'caution' : 'neutral'}>{t(cliStatusKey(attention))}</Badge>
    : state && state !== 'ready' ? <AgentStateBadge state={state} /> : undefined

  // An added agent that was removed, or never was here: the link outlived it.
  const gone = layout || custom || own ? null : startRefusal(data, agent)
  if (gone) {
    return <PageNotFound title={gone} back={{ to: isAdmin ? OTHER_AGENTS_PATH : '/settings', label: t(isAdmin ? 'acp.settings.title' : 'settings.title') }} />
  }

  // Nothing to set, nor to sign in to, before it is there.
  const panel = missing ? <MissingCliPage entry={missing} /> : <TabPanel agent={agent} tab={tab} isAdmin={isAdmin} />
  return (
    <div className={phone ? 'flex flex-col gap-4' : 'contents'}>
      <SettingsHeader
        icon={<AgentIcon agent={agent} size={20} />}
        title={agentLabel(agent)}
        detail={description}
        badge={badge}
      />
      {/* A tab alone says nothing: its panel is the page. */}
      {tabs.length === 1 || missing ? panel : (
        <Tabs<CliSettingsTab>
          label={agentLabel(agent)}
          pinned="phone"
          value={tab}
          // General is the page's own address, the one cliSettingsPath writes.
          onChange={(next) => setParams(next === 'general' ? {} : { section: next }, { replace: true })}
          tabs={tabs.map((value) => ({ value, label: t((value === 'accounts' && layout?.accountsLabel) || TAB_LABELS[value]) }))}
        >
          {panel}
        </Tabs>
      )}
    </div>
  )
}

const TAB_LABELS: Record<CliSettingsTab, MessageKey> = {
  general: 'cliSettings.tab.general',
  defaults: 'cliSettings.tab.defaults',
  accounts: 'cliSettings.tab.accounts',
  endpoints: 'cliSettings.tab.endpoints',
  models: 'cliSettings.tab.models',
}

/**
 * Who each CLI signs in as: Claude's API keys and subscriptions, OpenCode's model providers (an
 * administrator's), an account home of its own for the others.
 */
const ACCOUNTS_TABS: Record<BuiltinAgent, (isAdmin: boolean) => ReactNode> = {
  claude: () => <ClaudeAccountsTab />,
  codex: () => <HomeAccountsTab agent="codex" />,
  opencode: (isAdmin) => (isAdmin ? <OpencodeProvidersTab /> : <OpencodeAdminOnly />),
  grok: () => <HomeAccountsTab agent="grok" />,
  antigravity: () => <HomeAccountsTab agent="antigravity" />,
  copilot: () => <HomeAccountsTab agent="copilot" />,
}

function TabPanel({ agent, tab, isAdmin }: { agent: AgentKind; tab: CliSettingsTab; isAdmin: boolean }) {
  switch (tab) {
    case 'general':
      return <GeneralTab agent={agent} />
    case 'defaults':
      return <DefaultsTab agent={agent} />
    case 'endpoints':
      return <OpencodeEndpointsTab />
    case 'models':
      return <OpencodeModelsTab />
    case 'accounts':
      return builtinRow(ACCOUNTS_TABS, agent)?.(isAdmin)
  }
}

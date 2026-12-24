import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { BuiltinAgent, CliSettingsTab } from '@sillage/protocol'
import { AgentIcon } from '../components/AgentIcon'
import { ClaudeAccountsTab } from '../components/cli-settings/ClaudeAccountsTab'
import { cliStatusKey } from '../components/cli-settings/CliVersion'
import { DefaultsTab } from '../components/cli-settings/DefaultsTab'
import { GeneralTab } from '../components/cli-settings/GeneralTab'
import { HomeAccountsTab } from '../components/cli-settings/HomeAccountsTab'
import { OpencodeAdminOnly, OpencodeEndpointsTab, OpencodeModelsTab, OpencodeProvidersTab } from '../components/cli-settings/OpencodeProvidersTabs'
import { SettingsHeader } from '../components/settings/SettingsKit'
import { Badge, Tabs } from '../components/ui'
import { agentLabel, agentMeta } from '../lib/agent-identities'
import { availabilityOf, builtinEntries, cliNeedsUpdate, useAgentAvailability } from '../lib/agents'
import { CLI_PAGE_LAYOUT, cliSettingsTabs } from '../lib/cli-settings'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'

/**
 * Everything that belongs to one CLI, on one page: the CLI itself (General), what its new
 * conversations start with (Defaults) and who it signs in as (Accounts; for OpenCode, the model
 * providers, with their endpoints and models). One entry per CLI in the settings list replaced
 * one page per kind of setting, each with a CLI picker or a row per CLI.
 *
 * Tabs live in `?section=`, like the voice and instructions pages: a notification or a composer
 * link opens the right one, and switching tabs replaces the history entry instead of stacking.
 */
export function CliSettingsPage({ agent }: { agent: BuiltinAgent }) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const [params, setParams] = useSearchParams()
  const { data } = useAgentAvailability()
  const entry = availabilityOf(builtinEntries(data?.agents), agent)
  const tabs = cliSettingsTabs(agent, isAdmin)
  const tab = tabs.find((value) => value === params.get('section')) ?? 'general'

  // The header says at a glance whether the CLI is there and which version runs; the badge only
  // when something needs doing, since every other state is the normal one.
  const description = [
    agentMeta(agent).vendor,
    entry?.installed && entry.version ? t('cliSettings.header.version', { version: entry.version }) : null,
  ].filter(Boolean).join(' · ')
  const attention = entry !== undefined && (!entry.installed || !entry.enabled || cliNeedsUpdate(entry)) ? entry : null

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        icon={<AgentIcon agent={agent} size={20} />}
        title={agentLabel(agent)}
        description={description}
        badge={attention ? <Badge tone={cliNeedsUpdate(attention) ? 'caution' : 'neutral'}>{t(cliStatusKey(attention))}</Badge> : undefined}
      />
      <Tabs<CliSettingsTab>
        label={agentLabel(agent)}
        pinned={false}
        value={tab}
        // General is the page's own address, the one cliSettingsPath writes.
        onChange={(next) => setParams(next === 'general' ? {} : { section: next }, { replace: true })}
        tabs={tabs.map((value) => ({ value, label: t(value === 'accounts' ? CLI_PAGE_LAYOUT[agent].accountsLabel : TAB_LABELS[value]) }))}
      >
        <TabPanel agent={agent} tab={tab} isAdmin={isAdmin} />
      </Tabs>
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

function TabPanel({ agent, tab, isAdmin }: { agent: BuiltinAgent; tab: CliSettingsTab; isAdmin: boolean }) {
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
      return ACCOUNTS_TABS[agent](isAdmin)
  }
}

import { Download, GitCommitHorizontal, ShieldOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { DEFAULT_CLI_OPTIONS, isAcpAgent, type AgentKind, type BuiltinAgent } from '@sillage/protocol'
import { AgentGeneral } from '../acp-agents/AgentGeneral'
import { SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { DeskGeneral, MissingCli } from './DeskGeneral'
import { Banner, Switch } from '../ui'
import { agentLabel } from '../../lib/agent-identities'
import { availabilityOf, installOffered, useAgentAvailability, useHiddenAgents, type BuiltinAvailability } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { useUpdateCliOptions, useUserSettings } from '../../lib/user-settings'
import { usePhoneLayout } from '../../lib/viewport'
import { CliVersionGroup } from './CliVersion'

/**
 * What concerns the CLI itself rather than one conversation: which version runs, whether a missing
 * one is offered for installation, and the options it applies to every session it starts.
 */
export function GeneralTab({ agent }: { agent: AgentKind }) {
  const phone = usePhoneLayout()
  if (isAcpAgent(agent)) return <AgentGeneral agentKey={agent} />
  if (!phone) return <DeskGeneral agent={agent}>{OPTION_GROUPS[agent]?.() ?? null}</DeskGeneral>
  return (
    <div className="flex flex-col gap-4">
      <CliVersionGroup agent={agent} extra={<OfferInstallRow agent={agent} />} />
      {OPTION_GROUPS[agent]?.() ?? null}
    </div>
  )
}

/** The page of a CLI that is not installed, on larger screens: no tabs, there is nothing to set yet. */
export function MissingCliPage({ entry }: { entry: BuiltinAvailability }) {
  const { data: me } = useCurrentUser()
  return <MissingCli entry={entry} offer={installOffered(entry, me?.isAdmin === true) ? <SettingsGroup><OfferInstallRow agent={entry.agent} /></SettingsGroup> : null} />
}

/** The options each CLI applies to every session it starts (`CliOptions`), after its version. */
const OPTION_GROUPS: Record<BuiltinAgent, (() => ReactNode) | null> = {
  claude: () => <ClaudeOptions />,
  codex: null,
  opencode: null,
  grok: null,
  antigravity: null,
  copilot: null,
}

/** What removes a question comes last on larger screens, where the page is read in one look. */
function ClaudeOptions() {
  return usePhoneLayout() ? <><ClaudePermissionsGroup /><ClaudeGitGroup /></> : <><ClaudeGitGroup /><ClaudePermissionsGroup /></>
}

/**
 * The new-conversation page's « hide » on a missing CLI, readable and reversible here too: it was
 * the only per-CLI preference with no place in Settings. Shown when that page offers the install,
 * to an administrator while the CLI is missing: the only time it hides anything.
 */
function OfferInstallRow({ agent }: { agent: BuiltinAgent }) {
  const t = useTranslate()
  const { data } = useAgentAvailability()
  const { data: me } = useCurrentUser()
  const hidden = useHiddenAgents()
  const entry = availabilityOf(data?.agents, agent)
  if (!installOffered(entry, me?.isAdmin === true)) return null
  const offered = !hidden.hidden.includes(agent)
  return (
    <SettingsRow icon={<Download size={16} />} title={t('cliSettings.offerInstall.title')} hint={t('cliSettings.offerInstall.hint')}>
      <Switch label={t('cliSettings.offerInstall.label', { label: agentLabel(agent) })} checked={offered} disabled={hidden.pending}
        onCheckedChange={(next) => (next ? hidden.show(agent) : hidden.hide(agent))} />
    </SettingsRow>
  )
}

/** What Claude Code still asks in « Allow everything », accepted for this account's sessions at once: the hint carries the risk. */
function ClaudePermissionsGroup() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: settings } = useUserSettings()
  const update = useUpdateCliOptions()
  const options = settings?.cliOptions.claude ?? DEFAULT_CLI_OPTIONS.claude
  return (
    <SettingsGroup title={t('cliSettings.permissions.title')}>
      <SettingsRow icon={<ShieldOff size={16} />} title={t('cliSettings.neverAsk.title')} detail={t('cliSettings.neverAsk.detail')} hint={t('cliSettings.neverAsk.hint')} save={update}>
        <Switch label={t('cliSettings.neverAsk.label')} checked={options.neverAskInBypass} disabled={!settings || update.isPending}
          onCheckedChange={(neverAskInBypass) => update.mutate({ claude: { neverAskInBypass } })} />
      </SettingsRow>
      {phone && update.error ? <li className="px-5 py-3"><Banner>{update.error.message}</Banner></li> : null}
    </SettingsGroup>
  )
}

/**
 * Claude's own git habits, set once for every session of this account. Read at launch: a session
 * already running keeps what it started with until it restarts, which the hint says.
 */
function ClaudeGitGroup() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: settings } = useUserSettings()
  const update = useUpdateCliOptions()
  const options = settings?.cliOptions.claude ?? DEFAULT_CLI_OPTIONS.claude
  return (
    <SettingsGroup title={t('cliSettings.git.title')}>
      <SettingsRow icon={<GitCommitHorizontal size={16} />} title={t('cliSettings.attribution.title')} hint={t('cliSettings.attribution.hint')} save={update}>
        {/* Held while a change is on its way: a second one could come back first and leave the switch showing the older value. */}
        <Switch label={t('cliSettings.attribution.label')} checked={options.attribution} disabled={!settings || update.isPending}
          onCheckedChange={(attribution) => update.mutate({ claude: { attribution } })} />
      </SettingsRow>
      {phone && update.error ? <li className="px-5 py-3"><Banner>{update.error.message}</Banner></li> : null}
    </SettingsGroup>
  )
}

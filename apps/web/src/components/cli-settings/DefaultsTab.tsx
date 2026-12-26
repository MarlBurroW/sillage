import { Plug, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { defaultConfigFor, isAcpAgent, type AgentConfig, type AgentKind } from '@sillage/protocol'
import { useAgentSettings } from '../chat/agent-settings'
import type { SettingGroup } from '../chat/ComposerSettings'
import { isSearchableModels } from '../chat/SettingsPanel'
import { ModelField } from '../schedule/GroupField'
import { SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Banner, Select } from '../ui'
import { useConversationAgent } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import { useUpdateAgentDefault, useUserSettings } from '../../lib/user-settings'

/**
 * Defaults for this CLI's future conversations.
 *
 * Account-level rather than instance-level: permission mode concerns the reader, and two people
 * in one project need not share safeguards. Existing conversations retain their own
 * configurations: changing defaults must not alter an open thread under the user's hands.
 *
 * Same categories and source as the composer panel: these settings are exactly what users find
 * there, expanded rather than hidden behind a single-line trigger.
 */
export function DefaultsTab({ agent }: { agent: AgentKind }) {
  const t = useTranslate()
  const { data: settings } = useUserSettings()
  const update = useUpdateAgentDefault()

  /**
   * Pending choice until the route confirms. Otherwise every selected option would revert
   * during the round trip. The page is keyed by CLI, so a choice never outlives its CLI.
   */
  const [edited, setEdited] = useState<AgentConfig | null>(null)
  const stored = settings?.agentDefaults[agent]
  const config = edited?.agent === agent ? edited : (stored ?? defaultConfigFor(agent))

  const save = (next: AgentConfig) => {
    setEdited(next)
    update.mutate(next)
  }

  const { refusal, usable } = useConversationAgent(agent)
  const { groups, mcp, catalogError } = useAgentSettings({ config, onConfigChange: save, probeModels: usable })

  return (
    <div className="flex flex-col gap-4">
      {refusal ? <Banner tone="caution">{refusal}</Banner> : null}
      {catalogError ? <Banner tone="caution">{t('composer.catalog.unavailable')}</Banner> : null}
      {update.isError ? <Banner>{t('cliDefaults.save.error')}</Banner> : null}

      {/*
       * Wait until account defaults are known: earlier display would offer values that are
       * not the user's, and clicking would save them permanently.
       */}
      {settings ? (
        <SettingsGroup title={t('cliDefaults.group.title')} hint={<>{t('cliDefaults.group.hint')}{isAcpAgent(agent) ? <><br /><br />{t('acp.defaults.hint')}</> : null}</>}>
          {groups.map((group) => (
            <GroupRow key={group.key} group={group} />
          ))}
          {/*
           * The control already has an icon and count: another surrounding marker would
           * create two handles for one setting.
           */}
          <SettingsRow icon={<Plug size={16} />} title={t('cliDefaults.mcp.label')} hint={t('cliDefaults.mcp.hint')}>
            {mcp}
          </SettingsRow>
        </SettingsGroup>
      ) : null}
    </div>
  )
}

/**
 * One category as a row with its dropdown: the model list is too long to expand, and consistent
 * controls are better than unique shapes for every setting. Warnings the trigger cannot carry
 * appear under the row's title: this is the only place safeguards are chosen without seeing the
 * work they govern.
 */
function GroupRow({ group }: { group: SettingGroup }) {
  const selected = group.options.find((option) => option.value === group.value)
  const searchable = isSearchableModels(group)
  return (
    <SettingsRow
      icon={group.icon}
      title={group.label}
      // Spans the row's width and wraps: a safeguard warning cut by an ellipsis would hide the point.
      detail={!searchable && selected?.tone === 'caution' ? (
        <span className="flex items-start gap-1.5 whitespace-normal sg-notice sg-notice-caution sg-notice-message">
          <ShieldAlert size={13} className="mt-0.5 shrink-0" />
          <span>{selected.hint}</span>
        </span>
      ) : null}
    >
      <div className="w-60 max-w-full">
        {searchable ? <ModelField group={group} /> : (
          <Select placeholder={group.label} value={group.value} options={group.options} onChange={group.onChange} />
        )}
      </div>
    </SettingsRow>
  )
}

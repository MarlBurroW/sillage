import { Plug, ShieldAlert, SlidersHorizontal } from 'lucide-react'
import { cloneElement, useState } from 'react'
import { Link } from 'react-router-dom'
import { cliSettingsPath, defaultConfigFor, isAcpAgent, type AgentConfig, type AgentKind } from '@sillage/protocol'
import { useAgentSettings } from '../chat/agent-settings'
import type { SettingGroup } from '../chat/ComposerSettings'
import { isSearchableModels } from '../chat/SettingsPanel'
import { ModelField, SettingLine } from '../schedule/GroupField'
import { SelfSaved, SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Banner, buttonClass, FieldRow, ListCard, PageState, RowBelow, RowCause, Select, StateTile } from '../ui'
import { agentLabel } from '../../lib/agent-identities'
import { availabilityOf, useAgentAvailability, useConversationAgent } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import { useUpdateAgentDefault, useUserSettings } from '../../lib/user-settings'
import { usePhoneLayout } from '../../lib/viewport'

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
  const phone = usePhoneLayout()
  const account = useUserSettings()
  const { data: settings } = account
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
  const [touched, setTouched] = useState('')
  const hint = <>{t('cliDefaults.group.hint')}{isAcpAgent(agent) ? <><br /><br />{t('acp.defaults.hint')}</> : null}</>

  const { data: availability } = useAgentAvailability()
  const custom = availabilityOf(availability?.agents, agent)?.custom

  if (!phone && custom && custom.state !== 'ready' && groups.length === 0) return <NothingToChoose agent={agent} refusal={refusal} />
  if (!phone) return (
    <PageState query={account} rows={8} failed={t('cliDefaults.loadError')}>
      <ListCard title={t('cliDefaults.group.title')} hint={hint}>
        {/* What this CLI cannot do now concerns every line under it. */}
        {refusal || catalogError ? <RowBelow>{refusal ? <RowCause>{refusal}</RowCause> : null}{catalogError ? <RowCause>{t('composer.catalog.unavailable')}</RowCause> : null}</RowBelow> : null}
        {inReadingOrder(groups).map((group) => (
          <SettingLine key={group.key} group={{ ...group, onChange: (value) => { setTouched(group.key); group.onChange(value) } }} save={touched === group.key ? update : undefined} refused={t('cliDefaults.save.error')} />
        ))}
        {mcp ? (
          <FieldRow icon={<Plug size={16} />} label={t('cliDefaults.mcp.label')} hint={t('cliDefaults.mcp.hint')} status={touched === 'mcp' ? <SelfSaved save={update} /> : undefined}>
            {cloneElement(mcp, {
              presentation: 'field',
              onSelectedChange: (ids) => { setTouched('mcp'); mcp.props.onSelectedChange(ids) },
              onSillageChange: (on) => { setTouched('mcp'); mcp.props.onSillageChange(on) },
              onStrictChange: (strict) => { setTouched('mcp'); mcp.props.onStrictChange(strict) },
            })}
          </FieldRow>
        ) : null}
        {touched === 'mcp' && update.isError ? <RowBelow><RowCause live tone="critical">{t('cliDefaults.save.error')}</RowCause></RowBelow> : null}
      </ListCard>
    </PageState>
  )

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
        <SettingsGroup title={t('cliDefaults.group.title')} hint={hint}>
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

/** The account decides which models there are: it comes right after the model, where one looks for the missing one. */
function inReadingOrder(groups: SettingGroup[]): SettingGroup[] {
  const account = groups.filter((group) => group.key === 'account')
  return groups.flatMap((group) => (group.key === 'account' ? [] : group.key === 'model' ? [group, ...account] : [group]))
}

/** Its models and modes come from the agent itself, once it answers: nothing to choose before. `refusal` is why it does not. */
function NothingToChoose({ agent, refusal }: { agent: AgentKind; refusal: string | null }) {
  const t = useTranslate()
  return (
    <ListCard aria-label={agentLabel(agent)} content="bare">
      <StateTile icon={<SlidersHorizontal size={22} />} title={t('acp.defaults.none.title')} text={refusal ?? t('acp.defaults.none.text')}
        action={<Link to={cliSettingsPath(agent)} replace className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('acp.defaults.none.action')}</Link>} />
    </ListCard>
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

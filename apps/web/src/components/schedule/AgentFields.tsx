import { ChevronDown, ChevronUp, ShieldAlert, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { AgentConfig, AgentKind } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { AgentSelect } from '../AgentSelect'
import { useAgentSettings } from '../chat/agent-settings'
import type { SettingGroup } from '../chat/ComposerSettings'
import { isSearchableModels } from '../chat/SettingsPanel'
import { Banner, FieldLabel, Select } from '../ui'
import { ModelField } from './GroupField'
import { cautionOf, settingOrder, settingsMoved } from './setting-order'
import { mayWaitForSomeone } from './waits'

const unchanged = () => {}

/** The agent of an automation as fields in pairs, for a window. */
export function AgentFields({ agent, onAgent, config, start, groups, refusal, catalogError }: {
  agent: AgentKind
  onAgent: (agent: AgentKind) => void
  config: AgentConfig
  /** What a new conversation of this agent starts with: the rest says, folded, where it differs. */
  start: AgentConfig
  groups: SettingGroup[]
  refusal: string | null
  catalogError: Error | null
}) {
  const t = useTranslate()
  const [more, setMore] = useState(false)
  // Same lists, already read: no probe, or each would start the CLI.
  const { groups: started } = useAgentSettings({ config: start, onConfigChange: unchanged, probeModels: false })
  const { daily, others } = settingOrder(groups)
  const moved = settingsMoved(others, started).map((entry) => t('automations.form.agent.moved', entry))
  return (
    <>
      {refusal ? <Banner>{refusal}</Banner> : null}
      <div className="task-pairs">
        <AgentSelect value={agent} onChange={onAgent} />
        {daily.map((group) => <GroupChoice key={group.key} group={group} />)}
      </div>
      {catalogError ? <p className="task-say" data-tone="caution"><TriangleAlert size={14} aria-hidden />{t('composer.catalog.unavailable')}</p> : null}
      <Cautions groups={daily} waits={mayWaitForSomeone(config)} />
      {others.length > 0 ? (
        <button type="button" className="task-more" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
          <span>{t('automations.form.agent.more')}</span>
          {!more && moved.length > 0 ? <span className="task-more-says">{moved.join(', ')}</span> : null}
        </button>
      ) : null}
      {more ? <>
        <div className="task-pairs">{others.map((group) => <GroupChoice key={group.key} group={group} />)}</div>
        <Cautions groups={others} />
      </> : null}
    </>
  )
}

function GroupChoice({ group }: { group: SettingGroup }) {
  if (!isSearchableModels(group)) return <Select label={group.label} value={group.value} options={group.options} onChange={group.onChange} />
  return <div className="min-w-0"><FieldLabel>{group.label}</FieldLabel><ModelField group={group} /></div>
}

/** What nobody will be there to do, and what a value removes, for as long as they stand. */
function Cautions({ groups, waits = false }: { groups: SettingGroup[]; waits?: boolean }) {
  const t = useTranslate()
  const said = groups.flatMap((group) => {
    const text = cautionOf(group)
    return text ? [{ key: group.key, text }] : []
  })
  return (
    <>
      {waits ? <p className="task-say" data-tone="caution" data-unattended=""><TriangleAlert size={14} aria-hidden />{t('automations.form.agent.unattended')}</p> : null}
      {said.map((entry) => <p key={entry.key} className="task-say" data-tone="caution"><ShieldAlert size={14} aria-hidden />{entry.text}</p>)}
    </>
  )
}

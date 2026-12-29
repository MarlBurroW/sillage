import { useId, useState } from 'react'
import { defaultConfigFor, isPermissiveConfig, type AgentConfig, type AgentKind } from '@sillage/protocol'
import type { LineupRow } from '../../lib/benchmark-lineup'
import { startRefusal } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import type { Lineup, LineupSource } from '../../lib/use-lineup'
import { AgentSelect } from '../AgentSelect'
import { useAgentSettings } from '../chat/agent-settings'
import { isSearchableModels } from '../chat/SettingsPanel'
import { ModelField } from '../schedule/GroupField'
import { FormDialog } from '../settings/SettingsKit'
import { FieldLabel, Input, PageNotice, Select } from '../ui'
import { VARIED_KEYS } from './VariantEditor'

/**
 * One variant, in a window of its own: what runs it and what it is called. The lineup only takes it
 * once saved: a row that changed under the eyes at each choice would reorder and rename the others.
 */
export function VariantWindow({ row, lineup, source, onClose }: { row: LineupRow & { config: AgentConfig }; lineup: Lineup; source: LineupSource; onClose: () => void }) {
  const t = useTranslate()
  const field = useId()
  const { availability, defaults } = source
  const [config, setConfig] = useState(row.config)
  const [label, setLabel] = useState(row.label ?? '')
  const { groups, catalogError } = useAgentSettings({ config, onConfigChange: setConfig, probeModels: lineup.installed(config.agent) })
  const varied = groups.filter((group) => group.fixed || VARIED_KEYS.has(group.key))
  const refusal = startRefusal(availability, config.agent)
  const same = config === row.config
  const unlisted = same && lineup.facts.get(row.key)?.unlisted === true
  const changed = JSON.stringify([config, label.trim()]) !== JSON.stringify([row.config, row.label ?? ''])
  const name = lineup.titles.get(row.key) ?? ''
  const choose = (agent: AgentKind) => setConfig(defaults(agent) ?? defaultConfigFor(agent))
  const save = () => {
    lineup.configure(row.key, config, label.trim() || null)
    onClose()
  }
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={name} submitLabel={t('common.save')} submitDisabled={!changed} dirty={changed} onSubmit={save}>
      {refusal ? <PageNotice box tone="critical">{refusal}</PageNotice> : null}
      {unlisted ? <PageNotice box>{t('benchmark.lineup.unlisted')}</PageNotice> : null}
      {catalogError ? <PageNotice box>{t('composer.catalog.unavailable')}</PageNotice> : null}
      <div className="flex flex-col" data-variant-window="">
        <FieldLabel htmlFor={field} hint={t('benchmark.lineup.displayNameHint')}>{t('benchmark.lineup.displayName')}</FieldLabel>
        <Input id={field} autoComplete="off" value={label} maxLength={80} placeholder={row.label ? undefined : name} onChange={(event) => setLabel(event.target.value)} />
      </div>
      <div className="bench-pairs">
        <AgentSelect value={config.agent} onChange={choose} />
        {varied.map((group) => isSearchableModels(group)
          ? <div key={group.key} className="min-w-0"><FieldLabel>{group.label}</FieldLabel><ModelField group={group} /></div>
          : <Select key={group.key} label={group.label} value={group.value} options={group.options} onChange={group.onChange} />)}
      </div>
      {/* An unattended run that asks waits for somebody: said here, where it is decided. */}
      {isPermissiveConfig(config) ? null : <PageNotice box>{t('benchmark.form.unattended')}</PageNotice>}
    </FormDialog>
  )
}

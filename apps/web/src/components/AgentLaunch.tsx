import { ChevronDown } from 'lucide-react'
import { useState, type RefObject } from 'react'
import type { AgentConfig, AgentKind } from '@sillage/protocol'
import { agentLabel } from '../lib/agent-identities'
import { availabilityOf, unavailableReason, useAgentAvailability } from '../lib/agents'
import { startingConfig, useLaunchMemory } from '../lib/card-launch'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'
import { useUserSettings } from '../lib/user-settings'
import { usePhoneLayout } from '../lib/viewport'
import { AgentIcon } from './AgentIcon'
import { useAgentSettings } from './chat/agent-settings'
import { ComposerQuickSettings, ComposerSettingsButton, SettingsSurface, chipValue, valueLabel, type SettingGroup } from './chat/ComposerSettings'
import { EffortSlider } from './chat/EffortSlider'
import { RefreshButton, SettingNotice, SettingOptions, SettingsBody, SettingsHeading } from './chat/SettingsPanel'
import { Banner, FieldLabel, Segmented, Select, cx, inputClass } from './ui'

/** No pins beside the model chip: the full settings button is right next to it. */
const NO_PINS: string[] = []

/**
 * Who a launch outside the composer goes to: the CLI and its settings, as the project's last launch
 * left them. The panel that launches places `controls` and refuses while `blocked`.
 */
export function useAgentLaunch({ projectId, busy, inputRef }: {
  projectId: string
  busy: boolean
  inputRef: RefObject<HTMLTextAreaElement | null>
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: projects } = useProjects()
  const { data: userSettings } = useUserSettings()
  const { data: availability } = useAgentAvailability()
  const { memory, remember } = useLaunchMemory(projectId)

  // Only installed CLIs are offered: the draft is where missing ones get installed.
  const installed = (availability?.agents ?? []).filter((entry) => entry.installed).map((entry) => entry.agent)
  const remembered = memory.agent && (availability === undefined || installed.includes(memory.agent)) ? memory.agent : null
  const [chosenAgent, setChosenAgent] = useState<AgentKind | null>(null)
  const agent: AgentKind = chosenAgent ?? remembered ?? installed[0] ?? 'claude'
  const selected = availabilityOf(availability?.agents, agent)
  const blocked = unavailableReason(selected)
  const usable = selected?.installed === true

  // Last launch's settings for this CLI, else the same defaults as the draft.
  const [edited, setEdited] = useState<AgentConfig | null>(null)
  const config = edited?.agent === agent ? edited
    : (memory.configs[agent] ?? startingConfig(projects?.find((entry) => entry.id === projectId), userSettings, agent))
  const settings = useAgentSettings({ config, onConfigChange: setEdited, probeModels: usable, projectId })
  const settingsProps = {
    groups: settings.groups,
    summary: settings.summary,
    pinned: NO_PINS,
    narrow: false,
    mcp: settings.mcpPanel,
    disabled: busy,
    inputRef,
  }

  const said = <>
    {blocked ? <Banner>{blocked}</Banner> : null}
    {settings.catalogError ? <p className="text-xs text-ink-faint">{t('board.launch.catalogError')}</p> : null}
  </>
  const model = settings.groups.find((group) => group.key === 'model')
  // In a window, two fields like the others under their names: the ones of the composer inside.
  const controls = !phone ? <>
    <div className="grid grid-cols-2 gap-4">
      <div className="min-w-0">
        <FieldLabel>{t('board.launch.agent')}</FieldLabel>
        <Select placeholder={t('board.launch.agent')} value={agent} disabled={busy || installed.length < 2} onChange={setChosenAgent}
          options={(installed.length > 0 ? installed : [agent]).map((kind) => ({ value: kind, label: agentLabel(kind), icon: <AgentIcon agent={kind} size={16} /> }))} />
      </div>
      <div className="min-w-0">
        <FieldLabel action={<span className="-mr-1.5 flex [&>button]:size-(--sg-control-low)"><ComposerSettingsButton {...settingsProps} /></span>}>{model?.label ?? t('composer.settings.title')}</FieldLabel>
        {model ? <ModelField model={model} effort={settings.groups.find((group) => group.key === 'effort')} busy={busy} inputRef={inputRef} />
          // An added agent may offer no model: what it does offer stands behind the key above.
          : <div className={cx(inputClass, 'flex items-center text-ink-faint')}>{t('board.launch.noModel')}</div>}
      </div>
    </div>
    {said}
  </> : <>
    <div className="flex flex-wrap items-center gap-1.5">
      {installed.length > 1 ? (
        <Segmented
          wrap
          label={t('board.launch.agent')}
          value={agent}
          onChange={(next) => setChosenAgent(next)}
          options={installed.map((kind) => ({ value: kind, label: agentLabel(kind), icon: <AgentIcon agent={kind} size={15} /> }))}
        />
      ) : null}
      {/* The composer's own controls: same catalog, same effort slider, same full panel. */}
      <ComposerQuickSettings {...settingsProps} />
      <ComposerSettingsButton {...settingsProps} />
    </div>
    {said}
  </>

  return { config, blocked, usable, memory, remember, controls }
}

/** The model with its effort as a field: it opens the panel of the composer's own key. */
function ModelField({ model, effort, busy, inputRef }: { model: SettingGroup; effort?: SettingGroup; busy: boolean; inputRef: RefObject<HTMLTextAreaElement | null> }) {
  const t = useTranslate()
  const title = effort ? t('composer.settings.modelEffort') : model.label
  return (
    <SettingsSurface label={title} inputRef={inputRef} disabled={busy} quick side="bottom" trigger={
      <button type="button" disabled={busy} aria-label={t('composer.settings.quick', { setting: title, value: [valueLabel(model, t), effort ? valueLabel(effort, t) : null].filter(Boolean).join(' · ') })}
        className={cx(inputClass, 'desk-control flex w-full items-center gap-2 text-left data-[state=open]:border-accent')}>
        <span className="min-w-0 flex-1 truncate">{chipValue(model, t)}{effort ? <span className="text-ink-faint"> {chipValue(effort, t)}</span> : null}</span>
        <ChevronDown aria-hidden size={16} className="shrink-0 text-ink-faint" />
      </button>
    }>
      {(close) => <>
        <SettingsHeading title={title} onClose={() => close()} action={model.refresh ? <RefreshButton group={model} refresh={model.refresh} /> : null} />
        <SettingsBody>
          <SettingNotice group={model} />
          <SettingOptions group={model} disabled={busy} dense onPick={model.onChange} />
        </SettingsBody>
        {effort ? <section aria-label={effort.label} className="shrink-0 border-t border-line p-3"><EffortSlider group={effort} model={model} disabled={busy} /></section> : null}
      </>}
    </SettingsSurface>
  )
}

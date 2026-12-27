import { useState, type RefObject } from 'react'
import type { AgentConfig, AgentKind } from '@sillage/protocol'
import { agentLabel } from '../lib/agent-identities'
import { availabilityOf, unavailableReason, useAgentAvailability } from '../lib/agents'
import { startingConfig, useLaunchMemory } from '../lib/card-launch'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'
import { useUserSettings } from '../lib/user-settings'
import { AgentIcon } from './AgentIcon'
import { useAgentSettings } from './chat/agent-settings'
import { ComposerQuickSettings, ComposerSettingsButton } from './chat/ComposerSettings'
import { Banner, Segmented } from './ui'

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

  const controls = <>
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
    {blocked ? <Banner>{blocked}</Banner> : null}
    {settings.catalogError ? <p className="text-xs text-ink-faint">{t('board.launch.catalogError')}</p> : null}
  </>

  return { config, blocked, usable, memory, remember, controls }
}

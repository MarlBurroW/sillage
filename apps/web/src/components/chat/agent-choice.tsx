import { useMemo, useState } from 'react'
import { isAcpConfig, type AgentConfig, type AgentKind, type ConversationDto } from '@sillage/protocol'
import { AgentIcon } from '../AgentIcon'
import { agentLabel, agentMeta } from '../../lib/agent-identities'
import { availabilityOf, catalogModel, checkWarning, unavailableReason, useAgentAvailability, useAgentModels } from '../../lib/agents'
import { startingConfig } from '../../lib/card-launch'
import { useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import { useUserSettings } from '../../lib/user-settings'
import { usePhoneLayout } from '../../lib/viewport'
import { Select } from '../ui'
import type { SettingGroup, SettingOption } from './ComposerSettings'
import { isSearchableModels } from './SettingsPanel'
import { contextMeta } from './agent-settings'
import { acpSettings } from './cli-settings/acp'
import { ModelField } from '../schedule/GroupField'

/** CLI, model and account for a session started from another one: a handoff, a guided review. */
export function useAgentChoice(source: Pick<ConversationDto, 'projectId'>, candidates: readonly AgentKind[], open: boolean) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: availability } = useAgentAvailability()
  const { data: projects } = useProjects()
  const { data: userSettings } = useUserSettings()

  const [chosen, setChosen] = useState<AgentKind | null>(null)
  // Initially select the first installed candidate rather than requiring extra clicks from a disabled option.
  const agent =
    chosen ??
    candidates.find((candidate) => unavailableReason(availabilityOf(availability?.agents, candidate)) === null) ??
    candidates[0]!

  const { data: catalog, isPending: modelsPending } = useAgentModels(agent, open)
  const project = projects?.find((entry) => entry.id === source.projectId)
  const defaults = useMemo(() => startingConfig(project, userSettings, agent), [project, userSettings, agent])
  // Like drafts, discard configuration when switching CLIs.
  const [config, setConfig] = useState<AgentConfig | null>(null)
  const effective = config?.agent === agent ? config : defaults

  const agentOptions = candidates.map((candidate) => {
    const entry = availabilityOf(availability?.agents, candidate)
    return {
      value: candidate,
      label: agentLabel(candidate),
      hint: unavailableReason(entry) ?? checkWarning(entry) ?? agentMeta(candidate).blurb,
      icon: <AgentIcon agent={candidate} size={phone ? 15 : 16} />,
    }
  })
  const selected = availabilityOf(availability?.agents, agent)

  const models = catalog?.models ?? []
  const modelOptions: SettingOption[] = models.map((model) => ({
    value: model.value,
    label: model.displayName,
    hint: [model.description, model.isDefault ? t('composer.model.default') : null].filter(Boolean).join(' · ') || undefined,
    group: model.group,
    meta: contextMeta(model.contextWindow, t),
  }))
  const model = effective.model || models.find((entry) => entry.isDefault)?.value || ''
  if (model && !catalogModel(models, model)) {
    modelOptions.push({ value: model, label: model, hint: t('composer.select.saved') })
  }
  // An added agent may have no model to offer, and one left to its choice stays so: nothing here
  // knows which it would take.
  const modelGroup: SettingGroup | null = isAcpConfig(effective)
    ? acpSettings({ config: effective, change: setConfig, t, catalog }).groups.find((group) => group.key === 'model') ?? null
    : {
        key: 'model',
        label: t('composer.setting.model'),
        options: modelOptions,
        value: model,
        onChange: (next) => setConfig({ ...effective, model: next } as AgentConfig),
      }

  return {
    agent,
    agentOptions,
    selectAgent: (next: AgentKind) => {
      setChosen(next)
      setConfig(null)
    },
    blocked: unavailableReason(selected),
    // `blocked` stays null while availability loads: usage probes wait until the CLI is known to be
    // installed, or a disabled one answers with refusals.
    usable: selected?.installed === true,
    modelGroup,
    modelsPending,
    config: effective,
    setConfig,
    /** What to launch: the shown default model of a built-in CLI is written out. */
    launchConfig: isAcpConfig(effective) ? effective : { ...effective, model } as AgentConfig,
  }
}

export type AgentChoice = ReturnType<typeof useAgentChoice>

/** Searchable where the catalog is long, a plain list otherwise, absent for an agent without one. */
export function ModelChoice({ choice }: { choice: Pick<AgentChoice, 'modelGroup' | 'blocked' | 'modelsPending'> }) {
  const t = useTranslate()
  const { modelGroup, blocked, modelsPending } = choice
  if (!modelGroup) return null
  return isSearchableModels(modelGroup) ? (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium text-ink-soft">{modelGroup.label}</span>
      <ModelField group={modelGroup} disabled={blocked !== null} />
    </div>
  ) : (
    <Select
      label={modelGroup.label}
      value={modelGroup.value}
      options={modelGroup.options}
      placeholder={modelsPending ? t('conversation.handoff.modelsLoading') : undefined}
      disabled={modelGroup.options.length === 0 || blocked !== null}
      onChange={modelGroup.onChange}
    />
  )
}

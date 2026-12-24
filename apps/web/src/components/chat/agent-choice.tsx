import { useMemo, useState } from 'react'
import type { AgentConfig, AgentKind, ConversationDto } from '@sillage/protocol'
import { AgentIcon } from '../AgentIcon'
import { agentLabel, agentMeta } from '../../lib/agent-identities'
import { availabilityOf, catalogModel, unavailableReason, useAgentAvailability, useAgentModels } from '../../lib/agents'
import { startingConfig } from '../../lib/card-launch'
import { useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import { useUserSettings } from '../../lib/user-settings'
import { Select } from '../ui'
import type { SettingGroup, SettingOption } from './ComposerSettings'
import { isSearchableModels } from './SettingsPanel'
import { contextMeta } from './agent-settings'
import { ModelField } from '../schedule/GroupField'

/** CLI, model and account for a session started from another one: a handoff, a guided review. */
export function useAgentChoice(source: ConversationDto, candidates: readonly AgentKind[], open: boolean) {
  const t = useTranslate()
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
      hint: unavailableReason(entry) ?? agentMeta(candidate).blurb,
      icon: <AgentIcon agent={candidate} size={15} />,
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
  const modelGroup: SettingGroup = {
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
    /** What to launch: the shown default model is written out. */
    launchConfig: { ...effective, model } as AgentConfig,
  }
}

export type AgentChoice = ReturnType<typeof useAgentChoice>

/** Searchable where the catalog is long, a plain list otherwise. */
export function ModelChoice({ choice }: { choice: AgentChoice }) {
  const t = useTranslate()
  const { modelGroup, blocked, modelsPending } = choice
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

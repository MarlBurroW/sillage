import { Brain, Compass, Settings2, Sparkles } from 'lucide-react'
import type { ReactElement } from 'react'
import { CLI_DEFAULT, type AcpAgentConfig, type AcpOption } from '@sillage/protocol'
import { effortLabel } from '../../../lib/agents'
import type { MessageKey } from '../../../lib/i18n'
import { setting, type SettingChoice, type SettingGroup, type SummarySegment } from '../ComposerSettings'
import { CLI_DEFAULT_CHOICE, contextMeta, type SettingsContext, type SettingsModel } from './shared'

/**
 * Settings of an agent an administrator added (docs/ACP-AGENTS.md): the options it reports, in its
 * own words and nothing else. Sillage names the three every CLI has, and knows of no mode whether
 * it is safe: none carries a tone, and the mode never leaves the composer.
 */
const NAMED: Record<Exclude<AcpOption['role'], 'other'>, { label: MessageKey; icon: ReactElement }> = {
  model: { label: 'composer.setting.model', icon: <Sparkles size={15} className="roomy:size-4" /> },
  effort: { label: 'composer.setting.effort', icon: <Brain size={15} className="roomy:size-4" /> },
  mode: { label: 'composer.setting.mode', icon: <Compass size={15} className="roomy:size-4" /> },
}

type AcpSettingsContext =
  & Pick<SettingsContext<AcpAgentConfig>, 'config' | 'change' | 't' | 'catalog'>
  & Partial<Pick<SettingsContext<AcpAgentConfig>, 'agentOptions' | 'catalogRefresh' | 'isAdmin'>>

/** What was chosen for an option; undefined while it is left to the agent. */
function chosenValue(config: AcpAgentConfig, option: AcpOption): string | boolean | undefined {
  return option.role === 'other' ? config.options[option.id] : config[option.role] || undefined
}

/** Leaving an option to the agent removes it: a configuration nobody tuned stays equal to the defaults. */
function withValue(config: AcpAgentConfig, option: AcpOption, value: string | boolean): AcpAgentConfig {
  if (option.role !== 'other') return { ...config, [option.role]: value }
  const { [option.id]: _former, ...options } = config.options
  return { ...config, options: value === CLI_DEFAULT ? options : { ...options, [option.id]: value } }
}

/** A switch has a third state here, left to the agent, so it is a list like the others. */
function switchChoices({ t }: AcpSettingsContext, { name }: AcpOption): SettingChoice<string>[] {
  return ([['true', 'acp.option.on'], ['false', 'acp.option.off']] as const).map(([value, key]) => ({
    value, label: t(key), short: t('composer.settings.quick', { setting: name, value: t(key) }),
  }))
}

function selectChoices(ctx: AcpSettingsContext, option: AcpOption): SettingChoice<string>[] {
  const { t } = ctx
  return option.choices.map(({ value, name, description, group }) => ({
    value,
    label: option.role === 'effort' ? effortLabel(t, { value, label: name, hint: null }) : name,
    hint: description ?? undefined,
    group: group ?? undefined,
    meta: option.role === 'model' ? contextMeta(ctx.catalog?.models.find((model) => model.value === value)?.contextWindow, t) : undefined,
  }))
}

function choicesFor(ctx: AcpSettingsContext, option: AcpOption, chosen: string): SettingChoice<string>[] {
  const { t } = ctx
  const listed = option.type === 'boolean' ? switchChoices(ctx, option) : selectChoices(ctx, option)
  // Once something is chosen in a conversation, its session reports that choice: what the agent
  // would do by itself is no longer known.
  const current = ctx.agentOptions && chosen ? '' : String(option.current)
  const now = listed.find((choice) => choice.value === current)
  const named = now?.label ?? current
  return [
    named
      ? { value: CLI_DEFAULT_CHOICE, label: t('acp.option.agentChoiceNow', { value: named }), short: now?.short ?? named }
      : { value: CLI_DEFAULT_CHOICE, label: t('acp.option.agentChoice') },
    ...(chosen && !listed.some((choice) => choice.value === chosen) ? [{ value: chosen, label: chosen, hint: t('composer.select.saved') }] : []),
    ...listed,
  ]
}

function optionGroup(ctx: AcpSettingsContext, option: AcpOption): SettingGroup {
  const { config, t } = ctx
  const chosen = chosenValue(config, option)
  const value = typeof chosen === typeof option.current ? String(chosen) : CLI_DEFAULT
  const heading = option.role === 'other'
    ? { key: `option:${option.id}`, label: option.name, icon: <Settings2 size={15} className="roomy:size-4" /> }
    : { key: option.role, label: t(NAMED[option.role].label), icon: NAMED[option.role].icon }
  return setting({
    ...heading,
    options: choicesFor(ctx, option, value),
    value: value || CLI_DEFAULT_CHOICE,
    onChange: (choice) => ctx.change(withValue(config, option,
      choice === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : option.type === 'boolean' ? choice === 'true' : choice)),
    fixed: option.role === 'mode',
    // A running session keeps its own list: rereading the last check would not change it.
    refresh: option.role === 'model' && !ctx.agentOptions && ctx.isAdmin ? ctx.catalogRefresh : undefined,
  })
}

export function acpSettings(ctx: AcpSettingsContext): SettingsModel {
  const { config, t } = ctx
  const options = ctx.agentOptions ?? ctx.catalog?.options ?? []
  const ordered = [
    ...(['model', 'effort', 'mode'] as const).flatMap((role) => options.find((option) => option.role === role) ?? []),
    ...options.filter((option) => option.role === 'other'),
  ]
  const groups = ordered.map((option) => optionGroup(ctx, option))
  const summary = ordered.flatMap((option, index): SummarySegment[] => {
    const { key, label: name, options: choices, value } = groups[index]!
    const label = choices.find((choice) => choice.value === value)!.label
    if (option.role !== 'other') return [{ key, label }]
    // An option of the agent's own says nothing without its name, and matters once someone set it.
    return chosenValue(config, option) === undefined ? [] : [{ key, label: t('composer.settings.quick', { setting: name, value: label }) }]
  })
  return { groups, summary, mcpUnconfirmed: true }
}

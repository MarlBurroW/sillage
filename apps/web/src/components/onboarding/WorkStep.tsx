import { ChevronDown, ChevronRight, FileText, History, Shield, ShieldAlert, ShieldCheck, SlidersHorizontal, Zap } from 'lucide-react'
import { useState } from 'react'
import { agentKindSchema, type AgentConfig } from '@sillage/protocol'
import { useAgentAvailability } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import { withPermissionChoice, type PermissionChoice } from '../../lib/onboarding'
import { useUpdateAgentDefault, useUserSettings } from '../../lib/user-settings'
import { AGENT_LABELS, AgentIcon } from '../AgentIcon'
import { useAgentSettings } from '../chat/agent-settings'
import type { SettingGroup } from '../chat/ComposerSettings'
import { Banner, Card, Select, cx } from '../ui'
import { CardGrid, ChoiceCard, Question, StepTitle, Tip, useCommit, useGate, type StepProps } from './shell'

/** Relevant categories: model, effort, safeguards, budget. */
const DETAIL_KEYS = ['model', 'effort', 'approval', 'sandbox', 'budget']
const isDetailGroup = (group: SettingGroup) => DETAIL_KEYS.includes(group.key) || group.key.startsWith('permission')

/**
 * Agent working policy applied immediately to every CLI's defaults, so a CLI installed later starts
 * from the same stance, with detailed defaults of the installed CLIs collapsed below. Checkpoints are configured per project and not created by onboarding; explain
 * their default availability only.
 */
export function WorkStep({ nav, state, setAnswers }: StepProps) {
  const t = useTranslate()
  const { data: settings } = useUserSettings()
  const updateDefault = useUpdateAgentDefault()
  const [detailed, setDetailed] = useState(false)
  const { data: availability } = useAgentAvailability()
  // Detail cards probe the CLI for its model catalog: only installed ones can answer.
  const installed = agentKindSchema.options.filter((agent) => availability?.agents.some((entry) => entry.agent === agent && entry.installed))
  const choice = state.answers.permission

  useGate(nav, { canContinue: true, laterAllowed: true, skipAllowed: true })
  useCommit(nav, null)

  // Apply on click rather than Continue because detail panels must immediately reflect quick-policy choices.
  const choose = (next: PermissionChoice) => {
    setAnswers({ permission: next })
    if (!settings) return
    for (const agent of agentKindSchema.options) updateDefault.mutate(withPermissionChoice(settings.agentDefaults[agent], next))
  }

  const options: { value: PermissionChoice; icon: React.ReactNode; label: string; hint: string }[] = [
    { value: 'manual', icon: <Shield size={15} />, label: t('onboarding.work.permission.manual'), hint: t('onboarding.work.permission.manual.hint') },
    { value: 'auto', icon: <ShieldCheck size={15} />, label: t('onboarding.work.permission.auto'), hint: t('onboarding.work.permission.auto.hint') },
    { value: 'acceptEdits', icon: <FileText size={15} />, label: t('onboarding.work.permission.acceptEdits'), hint: t('onboarding.work.permission.acceptEdits.hint') },
    { value: 'bypass', icon: <Zap size={15} />, label: t('onboarding.work.permission.bypass'), hint: t('onboarding.work.permission.bypass.hint') },
  ]

  return (
    <>
      <StepTitle title={t('onboarding.work.title')} lead={t('onboarding.work.lead')} />

      <Question label={t('onboarding.work.permission')}>
        <CardGrid>
          {options.map((option) => (
            <ChoiceCard
              key={option.value}
              selected={choice === option.value}
              onClick={() => choose(option.value)}
              icon={option.icon}
              label={option.label}
              hint={option.hint}
              badge={option.value === 'auto' ? t('onboarding.recommended') : undefined}
            />
          ))}
        </CardGrid>
        {choice === 'bypass' ? <Banner tone="info">{t('onboarding.work.permission.bypass.warning')}</Banner> : null}
      </Question>

      {/*
       * Collapsed but full-width: quick choices suffice for most, detailed cards probe CLIs, yet
       * the option remains discoverable.
       */}
      {installed.length > 0 ? (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            aria-expanded={detailed}
            onClick={() => setDetailed((open) => !open)}
            className={cx(
              'flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors',
              detailed ? 'border-accent bg-accent-wash' : 'border-line bg-surface hover:border-line-strong',
            )}
          >
            <span className={cx('grid size-8 shrink-0 place-items-center rounded-md bg-surface-high', detailed ? 'text-accent' : 'text-ink-soft')}>
              <SlidersHorizontal size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">{t('onboarding.work.detail.toggle')}</span>
              <span className="mt-0.5 block text-xs leading-snug text-ink-faint">{t('onboarding.work.detail.hint')}</span>
            </span>
            <span className="shrink-0 text-ink-faint">{detailed ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
          </button>
          {detailed ? (
            <>
              <Tip>{t('onboarding.work.permission.scope')}</Tip>
              {settings
                ? installed.map((agent) => (
                    <AgentDefaultsCard key={agent} config={settings.agentDefaults[agent]} onChange={(config) => updateDefault.mutate(config)} />
                  ))
                : null}
            </>
          ) : null}
        </div>
      ) : null}

      {/*
       * A row rather than a card: checkpoints are project settings; onboarding only explains their
       * default availability.
       */}
      <p className="flex gap-2 text-xs leading-relaxed text-ink-faint">
        <History size={14} className="mt-0.5 shrink-0 text-positive" aria-hidden />
        <span>
          <span className="font-medium text-ink-soft">{t('project.settings.checkpoints')}</span> {t('onboarding.work.checkpoints.line')}
        </span>
      </p>
    </>
  )
}

/**
 * Detailed CLI defaults using relevant composer categories as compact selects. One component per
 * CLI because providers probe their CLI and hooks cannot run in loops.
 */
function AgentDefaultsCard({ config, onChange }: { config: AgentConfig; onChange: (config: AgentConfig) => void }) {
  const t = useTranslate()
  const { groups, catalogError } = useAgentSettings({ config, onConfigChange: onChange })
  const shown = groups.filter(isDetailGroup)
  const model = shown.find((group) => group.key === 'model')
  const loading = !catalogError && model !== undefined && model.options.length === 0

  return (
    <Card>
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <AgentIcon agent={config.agent} size={16} />
        <span className="text-sm font-semibold text-ink">{AGENT_LABELS[config.agent]}</span>
        {loading ? <span className="ml-auto text-xs text-ink-faint">{t('onboarding.work.detail.loading')}</span> : null}
      </div>
      <div className="flex flex-col gap-3 px-4 py-3">
        {catalogError ? <Banner tone="caution">{t('composer.catalog.unavailable')}</Banner> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {shown.map((group) => {
            const selected = group.options.find((option) => option.value === group.value)
            return (
              <div key={group.key} className="flex flex-col gap-1">
                <Select label={group.label} value={group.value} options={group.options} onChange={group.onChange} />
                {selected?.tone === 'caution' ? (
                  <p className="flex items-start gap-1.5 text-xs sg-notice sg-notice-caution sg-notice-message">
                    <ShieldAlert size={13} className="mt-0.5 shrink-0" />
                    <span>{selected.hint}</span>
                  </p>
                ) : null}
              </div>
            )
          })}
        </div>
        {config.agent !== 'claude' ? <p className="text-xs text-ink-faint">{t('onboarding.work.detail.noBudget')}</p> : null}
      </div>
    </Card>
  )
}

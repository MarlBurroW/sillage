import { CalendarClock, Webhook } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import {
  AUTOMATION_TEMPLATES,
  MAX_SCHEDULE_DURATION_MINUTES,
  MAX_SCHEDULE_INTERVAL_MINUTES,
  MAX_SCHEDULE_NAME_CHARS,
  MAX_SCHEDULE_PROMPT_CHARS,
  MIN_SCHEDULE_DURATION_MINUTES,
} from '@sillage/protocol'
import { AgentSelect } from '../AgentSelect'
import { CheckSection } from './CheckSection'
import { WindowsCadenceField } from './WindowsCadenceField'
import { GroupField } from './GroupField'
import { ScheduleWindow } from './ScheduleWindow'
import { CRON_PRESETS, SECTION_LABELS, useScheduleForm, type CadenceKind, type FormSection, type ScheduleFormModel, type ScheduleFormProps } from './use-schedule-form'
import { DecisionSettingsField } from '../decisions/DecisionSettingsField'
import { Banner, Button, Field, Select, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { agentLabel } from '../../lib/agent-identities'
import { cronToHuman } from '../../lib/cron'
import { deviceTimeZone, formatDayTime } from '../../lib/dates'
import { locale, useTranslate } from '../../lib/i18n'
import { TEMPLATE_LABELS } from '../../lib/automations'
import { describeCadence } from '../../lib/schedules'
import { usePhoneLayout } from '../../lib/viewport'

/**
 * Creates or changes an automation: a sheet on a phone, a window elsewhere. The form is held above
 * both, so a window made narrow keeps what is being written.
 */
export function ScheduleDialog(props: ScheduleFormProps) {
  const form = useScheduleForm(props)
  return usePhoneLayout() ? <ScheduleSheet form={form} onClose={props.onClose} /> : <ScheduleWindow form={form} onClose={props.onClose} />
}

function ScheduleSheet({ form, onClose }: { form: ScheduleFormModel; onClose: () => void }) {
  const t = useTranslate()
  const promptId = useId()
  const sectionId = useId()
  const {
    task, project, section, setSection, sections, invalidSection, name, setName, prompt, setPrompt, trigger, chooseTrigger, webhookCreation, template, chooseTemplate,
    kind, setKind, intervalValue, setIntervalValue, intervalUnit, setIntervalUnit, cron, setCron, cronHuman, onceAt, setOnceAt, windows, setWindows,
    cadence, nextRun, upcoming, agent, setAgent, groups, catalogError, refusal, maxDuration, setMaxDuration, durationValid, overlap, setOverlap,
    decisionSettings, setDecisionSettings, checkScript, setCheckScript, checkTimeout, setCheckTimeout, valid, busy, error, submit,
  } = form

  const kinds: { value: CadenceKind; label: string }[] = [
    { value: 'interval', label: t('schedule.form.kind.interval') },
    { value: 'windows', label: t('schedule.form.kind.windows') },
    { value: 'cron', label: t('schedule.form.kind.cron') },
    { value: 'once', label: t('schedule.form.kind.once') },
  ]

  // Keep editors, test results and scroll positions alive when moving between sections.
  const panel = (value: FormSection, children: ReactNode) => (
    <div
      id={`${sectionId}-${value}-panel`}
      role={webhookCreation ? undefined : 'tabpanel'}
      aria-labelledby={webhookCreation ? undefined : `${sectionId}-${value}-tab`}
      tabIndex={0}
      hidden={section !== value}
      className={cx('min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain p-5 sm:p-6', section === value ? 'flex' : 'hidden')}
    >{children}</div>
  )

  return (
    <Sheet.Root open onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content size={webhookCreation ? 'auto' : 'full'} width="40rem" busy={busy}
        className={webhookCreation ? undefined : 'h-[min(760px,95dvh)]'}>
        <Sheet.Header
          title={t(task ? 'schedule.form.editTitle' : 'automation.form.createTitle')}
          // Created from the Automations space, a task may go to any project or none: say which.
          detail={<span data-schedule-place>{project?.name ?? t('schedule.personal.one')}</span>}
          busy={busy}
        />

        {webhookCreation ? null : (
          <div role="tablist" aria-label={t('schedule.form.sections')} className="grid shrink-0 grid-cols-4 gap-x-1 border-b border-line px-3 sm:gap-x-3 sm:px-5">
            {sections.map((value, index) => (
              <button
                key={value}
                id={`${sectionId}-${value}-tab`}
                type="button"
                role="tab"
                aria-selected={section === value}
                aria-controls={`${sectionId}-${value}-panel`}
                tabIndex={section === value ? 0 : -1}
                onClick={() => setSection(value)}
                onKeyDown={(event) => {
                  const next = event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1
                    : event.key === 'ArrowRight' ? (index + 1) % sections.length
                      : event.key === 'ArrowLeft' ? (index + sections.length - 1) % sections.length : null
                  if (next === null) return
                  event.preventDefault()
                  setSection(sections[next]!)
                  document.getElementById(`${sectionId}-${sections[next]}-tab`)?.focus()
                }}
                className={cx('min-h-11 border-b-2 text-xs font-medium transition-colors sm:text-sm', section === value ? 'border-accent text-accent' : 'border-transparent text-ink-faint hover:text-ink')}
              >
                {t(SECTION_LABELS[value])}
              </button>
            ))}
          </div>
        )}
        <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
            {panel('request', <>
                {task ? null : (
                  <fieldset className="flex flex-col gap-2">
                    <legend className="mb-1.5 text-sm font-medium text-ink-soft">{t('automation.form.trigger')}</legend>
                    <div role="radiogroup" aria-label={t('automation.form.trigger')} className="grid gap-2 sm:grid-cols-2">
                      {([
                        { value: 'schedule', icon: <CalendarClock size={16} />, title: t('automation.form.trigger.schedule'), hint: t('automation.form.trigger.scheduleHint') },
                        { value: 'webhook', icon: <Webhook size={16} />, title: t('automation.form.trigger.webhook'), hint: t('automation.form.trigger.webhookHint') },
                      ] as const).map((entry) => (
                        <button
                          key={entry.value}
                          type="button"
                          role="radio"
                          aria-checked={trigger === entry.value}
                          onClick={() => chooseTrigger(entry.value)}
                          className={cx(
                            'flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors',
                            trigger === entry.value ? 'border-accent bg-accent-wash' : 'border-line hover:border-line-strong',
                          )}
                        >
                          <span className={cx('mt-0.5 shrink-0', trigger === entry.value ? 'text-accent' : 'text-ink-faint')}>{entry.icon}</span>
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-ink">{entry.title}</span>
                            <span className="block text-xs text-ink-faint">{entry.hint}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}

                {trigger === 'webhook' && !task ? (
                  <Select
                    label={t('automation.form.template')}
                    value={template}
                    onChange={chooseTemplate}
                    options={[
                      { value: 'generic', label: t('automation.template.generic'), hint: t('automation.template.genericHint') },
                      ...AUTOMATION_TEMPLATES.map((entry) => ({
                        value: entry.id,
                        label: t(TEMPLATE_LABELS[entry.id].title),
                        hint: t(TEMPLATE_LABELS[entry.id].description),
                      })),
                    ]}
                  />
                ) : null}

                {webhookCreation ? (
                  <p className="text-xs text-ink-faint">{t('automation.form.next')}</p>
                ) : null}

                <Field
                  label={t('schedule.form.name')}
                  placeholder={t(trigger === 'webhook' ? 'automation.form.namePlaceholder' : 'schedule.form.namePlaceholder')}
                  maxLength={MAX_SCHEDULE_NAME_CHARS}
                  value={name}
                  autoFocus={!task}
                  onChange={(event) => setName(event.target.value)}
                />

                {webhookCreation ? null : (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={promptId} className="text-sm font-medium text-ink-soft">
                      {t('schedule.form.prompt')}
                    </label>
                    <textarea
                      id={promptId}
                      rows={7}
                      maxLength={MAX_SCHEDULE_PROMPT_CHARS}
                      value={prompt}
                      placeholder={t('schedule.form.promptPlaceholder')}
                      onChange={(event) => setPrompt(event.target.value)}
                      className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-faint hover:border-line-strong focus:border-accent"
                    />
                    <details className="text-xs text-ink-faint">
                      <summary className="cursor-pointer py-1 text-ink-soft">{t('schedule.form.promptContext')}</summary>
                      <p className="mt-1">{t(trigger === 'webhook' ? 'automation.form.promptHint' : 'schedule.form.promptHint')}</p>
                    </details>
                  </div>

                )}
            </>)}
            {webhookCreation ? null : <>
              {trigger === 'schedule' ? panel('calendar', <>
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1.5 text-sm font-medium text-ink-soft">{t('schedule.form.cadence')}</legend>
                  <div role="radiogroup" aria-label={t('schedule.form.cadence')} className="flex gap-1 rounded-md border border-line bg-sunken p-1">
                    {kinds.map((entry) => (
                      <button
                        key={entry.value}
                        type="button"
                        role="radio"
                        aria-checked={kind === entry.value}
                        onClick={() => setKind(entry.value)}
                        className={cx(
                          'min-h-9 flex-1 rounded px-2 text-sm transition-colors',
                          kind === entry.value ? 'bg-surface-high font-medium text-ink' : 'text-ink-faint hover:text-ink-soft',
                        )}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>

                  {kind === 'interval' ? (
                    <div className="flex items-end gap-2">
                      <div className="w-28">
                        <Field
                          label={t('schedule.form.every')}
                          type="number"
                          min={1}
                          error={cadence ? undefined : t('schedule.form.intervalInvalid', { max: MAX_SCHEDULE_INTERVAL_MINUTES / 1440 })}
                          value={intervalValue}
                          onChange={(event) => setIntervalValue(event.target.value)}
                        />
                      </div>
                      <Select
                        className="flex-1"
                        value={intervalUnit}
                        onChange={setIntervalUnit}
                        placeholder={t('schedule.form.unit')}
                        options={[
                          { value: 'minutes', label: t('schedule.form.unit.minutes') },
                          { value: 'hours', label: t('schedule.form.unit.hours') },
                          { value: 'days', label: t('schedule.form.unit.days') },
                        ]}
                      />
                    </div>
                  ) : null}

                  {kind === 'cron' ? (
                    <>
                      <Field
                        label={t('schedule.form.cron')}
                        kind="code"
                        value={cron}
                        error={cadence ? undefined : t('archiving.schedule.invalid')}
                        onChange={(event) => setCron(event.target.value)}
                      />
                      <div className="flex flex-wrap gap-1.5 phone:gap-2">
                        {CRON_PRESETS.map((preset) => (
                          <button
                            key={preset.expression}
                            type="button"
                            onClick={() => setCron(preset.expression)}
                            className={cx(
                              'rounded-md border px-2 py-0.5 text-xs transition-colors phone:min-h-9 phone:px-3 phone:text-sm',
                              preset.expression === cron
                                ? 'border-accent bg-accent-wash text-ink'
                                : 'border-line text-ink-faint hover:border-line-strong hover:text-ink-soft',
                            )}
                          >
                            {t(preset.labelKey)}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}

                  {kind === 'windows' ? <WindowsCadenceField value={windows} onChange={setWindows} upcoming={upcoming} /> : null}

                  {kind === 'once' ? (
                    <Field
                      label={t('schedule.form.onceAt')}
                      type="datetime-local"
                      value={onceAt}
                      error={cadence && nextRun === null ? t('schedule.form.oncePast') : undefined}
                      onChange={(event) => setOnceAt(event.target.value)}
                    />
                  ) : null}

                  {cadence && nextRun !== null && kind !== 'windows' ? (
                    <p className="text-xs text-ink-faint">
                      {cronHuman ? <span className="text-ink-soft">{cronHuman}. </span> : null}
                      {t('schedule.form.nextRun', { date: formatDayTime(nextRun, kind === 'cron' ? deviceTimeZone() : undefined) })}
                      {kind === 'cron' ? ` ${t('schedule.form.serverClock')}` : null}
                    </p>
                  ) : null}
                </fieldset>

              </>) : null}
              {panel('agent', <>
                <AgentSelect value={agent} onChange={setAgent} />
                {refusal ? <Banner>{refusal}</Banner> : null}

                {catalogError ? <Banner tone="caution">{t('composer.catalog.unavailable')}</Banner> : null}
                <div className="grid gap-4 empty:hidden sm:grid-cols-2">
                  {groups.map((group) => (
                    <GroupField key={group.key} group={group} />
                  ))}
                </div>
                <Banner tone="info">{t('schedule.form.unattended')}</Banner>

              </>)}
              {panel('safeguards', <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label={t('schedule.form.maxDuration')}
                    hint={t('schedule.form.maxDurationHint')}
                    error={durationValid ? undefined : t('schedule.form.maxDurationInvalid', { max: MAX_SCHEDULE_DURATION_MINUTES })}
                    type="number"
                    min={MIN_SCHEDULE_DURATION_MINUTES}
                    max={MAX_SCHEDULE_DURATION_MINUTES}
                    value={maxDuration}
                    onChange={(event) => setMaxDuration(event.target.value)}
                  />
                  <Select
                    label={t('schedule.form.overlap')}
                    value={overlap}
                    onChange={setOverlap}
                    options={[
                      { value: 'skip', label: t('schedule.form.overlap.skip'), hint: t(trigger === 'webhook' ? 'automation.form.overlap.skipHint' : 'schedule.form.overlap.skipHint') },
                      { value: 'wait', label: t('schedule.form.overlap.wait'), hint: t(trigger === 'webhook' ? 'automation.form.overlap.waitHint' : 'schedule.form.overlap.waitHint') },
                    ]}
                  />
                </div>
                {/* Decisions wait in a project's Activity: a personal task has none to ask in. */}
                {project ? <DecisionSettingsField value={decisionSettings} onChange={setDecisionSettings} /> : null}
                {trigger === 'schedule' ? (
                  <CheckSection
                    projectId={project?.id ?? null}
                    taskId={task?.id}
                    script={checkScript}
                    timeout={checkTimeout}
                    onScriptChange={setCheckScript}
                    onTimeoutChange={setCheckTimeout}
                  />
                ) : null}

              </>)}
            </>}

          <Sheet.Footer className="flex-col items-stretch gap-3">
            {error ? <Banner>{error}</Banner> : null}
            {webhookCreation ? null : <div className="flex flex-wrap items-center justify-between cramped:hidden gap-x-3 gap-y-1 text-xs text-ink-faint">
              <span>{agentLabel(agent)}{cadence ? ` · ${describeCadence(cadence, (expression) => cronToHuman(expression, locale()))}` : ''}</span>
              {invalidSection ? <button type="button" className="text-accent underline underline-offset-2" onClick={() => {
                setSection(invalidSection)
                document.getElementById(`${sectionId}-${invalidSection}-tab`)?.focus()
              }}>{t('schedule.form.completeSection', { section: t(SECTION_LABELS[invalidSection]) })}</button> : null}
            </div>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={!valid || busy}>
                {t(task ? 'schedule.form.save' : trigger === 'webhook' ? 'automation.form.createAndConfigure' : 'schedule.form.create')}
              </Button>
            </div>
          </Sheet.Footer>
        </form>
      </Sheet.Content>
    </Sheet.Root>
  )
}

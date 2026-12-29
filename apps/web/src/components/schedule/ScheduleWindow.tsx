import { CalendarClock, Shuffle, TriangleAlert } from 'lucide-react'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import {
  AUTOMATION_TEMPLATES,
  MAX_DECISION_HOURS,
  MAX_SCHEDULE_DURATION_MINUTES,
  MAX_SCHEDULE_INTERVAL_MINUTES,
  MAX_SCHEDULE_NAME_CHARS,
  MAX_SCHEDULE_PROMPT_CHARS,
  MIN_SCHEDULE_DURATION_MINUTES,
  newScheduleSeed,
} from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { TEMPLATE_LABELS } from '../../lib/automations'
import { cronToHuman } from '../../lib/cron'
import { deviceTimeZone, formatDayTime, homeTimeZone } from '../../lib/dates'
import { lowerFirst } from '../../lib/format'
import { locale, useTranslate } from '../../lib/i18n'
import { PERSONAL_TASKS, describeCadence } from '../../lib/schedules'
import { Banner, Button, FieldLabel, InfoHint, Input, NumberField, Segmented, Select, Switch, TextArea } from '../ui'
import * as Sheet from '../ui/Sheet'
import { tabId } from '../ui/TabStrip'
import { AgentFields } from './AgentFields'
import { AutomationGroupMark } from './AutomationGroupMark'
import { CheckSection } from './CheckSection'
import { FormLine } from './FormLine'
import { CRON_PRESETS, SECTION_LABELS, type FormSection, type ScheduleFormModel } from './use-schedule-form'
import { ruleError } from './windows-draft'
import { WindowsField } from './WindowsField'

const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 } as const

/**
 * Creates or changes an automation on every screen but a phone's. Four parts under one name, all
 * kept as they are left: what an editor holds, a trial's answer, a scroll. A webhook only needs a
 * template and a name; the rest is settled on its page, on a real call.
 */
export function ScheduleWindow({ form, onClose }: { form: ScheduleFormModel; onClose: () => void }) {
  const t = useTranslate()
  const id = useId()
  const body = useRef<HTMLDivElement>(null)
  const { task, project, places, section, invalidSection, webhookCreation, name, prompt, trigger, cadence, valid, busy, error } = form
  // One scroller for four parts: each comes back where it was left.
  const tops = useRef<Partial<Record<FormSection, number>>>({})
  useLayoutEffect(() => { if (body.current) body.current.scrollTop = tops.current[section] ?? 0 }, [section])

  const missing = !name.trim() ? { text: t('automations.form.missing.name'), field: `${id}-name` }
    : webhookCreation ? null
      : !prompt.trim() ? { text: t('automations.form.missing.prompt'), field: `${id}-prompt` }
        : invalidSection ? { text: t('schedule.form.completeSection', { section: t(SECTION_LABELS[invalidSection]) }), field: calendarField(form, id) } : null
  const place = <span className="task-place" data-schedule-place=""><AutomationGroupMark project={project} size={14} />{project?.name ?? t('automations.form.place.personal')}</span>

  const parts: Record<FormSection, () => ReactNode> = {
    request: () => <RequestPart form={form} id={id} />,
    calendar: () => <CalendarPart form={form} id={id} />,
    agent: () => <AgentFields agent={form.agent} onAgent={form.setAgent} config={form.config} start={form.start} groups={form.groups} refusal={form.refusal} catalogError={form.catalogError} />,
    safeguards: () => <SafeguardsPart form={form} />,
  }

  return (
    <Sheet.Root open onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content width="parts" busy={busy} dirty={form.dirty} className={webhookCreation ? undefined : 'task-window'}>
        <form noValidate className="contents" onSubmit={(event) => { event.preventDefault(); form.submit() }}>
          <Sheet.Header<FormSection>
            title={t(task ? 'automations.form.edit' : 'automation.form.createTitle')} detail={places ? undefined : place} busy={busy}
            tabs={webhookCreation ? undefined : form.sections.map((value) => ({ value, label: t(SECTION_LABELS[value]) }))}
            tab={section} onTab={form.setSection} tabsPanel={id} />
          <Sheet.Body ref={body} onScroll={(event) => { tops.current[section] = event.currentTarget.scrollTop }} {...(webhookCreation ? null : { id, role: 'tabpanel', 'aria-labelledby': tabId(id, section) })}>
            {webhookCreation ? <div className="task-part"><RequestPart form={form} id={id} /></div>
              : form.sections.map((value) => <div key={value} hidden={value !== section} className="task-part">{parts[value]()}</div>)}
            {error ? <div className="mt-4"><Banner>{error}</Banner></div> : null}
          </Sheet.Body>
          <Sheet.Footer missing={missing}
            // Where it leads may be in another part: that one comes in sight first.
            onClickCapture={(event) => {
              if (!invalidSection || invalidSection === section || !(event.target as Element).closest('.sg-sheet-missing')) return
              flushSync(() => form.setSection(invalidSection))
            }}
            status={webhookCreation ? undefined : cadence ? `${agentLabel(form.agent)}, ${lowerFirst(describeCadence(cadence, (expression) => cronToHuman(expression, locale())))}` : agentLabel(form.agent)}>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" busy={busy} disabled={!valid}>{t(task ? 'schedule.form.save' : trigger === 'webhook' ? 'automation.form.createAndConfigure' : 'automations.form.create')}</Button>
          </Sheet.Footer>
        </form>
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** The field the foot leads to, in the part that says when it runs. */
function calendarField({ kind, windows }: ScheduleFormModel, id: string): string {
  if (kind !== 'windows') return `${id}-${kind}`
  return `${id}-rule-${Math.max(0, windows.rules.findIndex((rule) => ruleError(rule) !== null))}`
}

function RequestPart({ form, id }: { form: ScheduleFormModel; id: string }) {
  const t = useTranslate()
  const { task, project, places, trigger, webhookCreation } = form
  return (
    <>
      {places ? (
        <Select label={t('automations.form.place')} value={project?.id ?? PERSONAL_TASKS} onChange={(value) => form.setProject(places.find((entry) => entry.id === value) ?? null)} options={[
          { value: PERSONAL_TASKS, label: t('automations.form.place.personal'), icon: <AutomationGroupMark project={null} size={16} /> },
          ...places.map((entry) => ({ value: entry.id, label: entry.name, icon: <AutomationGroupMark project={entry} size={16} /> })),
        ]} />
      ) : null}
      {task ? null : (
        <FormLine label={t('automation.form.trigger')}>
          <Segmented label={t('automation.form.trigger')} value={trigger} onChange={form.chooseTrigger} options={[
            { value: 'schedule', label: t('automation.form.trigger.schedule') },
            { value: 'webhook', label: t('automation.form.trigger.webhook') },
          ]} />
        </FormLine>
      )}
      {webhookCreation ? (
        <div className="min-w-0">
          <FieldLabel hint={t('automations.form.template.hint')}>{t('automation.form.template')}</FieldLabel>
          <Select placeholder={t('automation.form.template')} value={form.template} onChange={form.chooseTemplate} options={[
            { value: 'generic', label: t('automation.template.generic'), hint: t('automation.template.genericHint') },
            ...AUTOMATION_TEMPLATES.map((entry) => ({ value: entry.id, label: t(TEMPLATE_LABELS[entry.id].title), hint: t(TEMPLATE_LABELS[entry.id].description) })),
          ]} />
        </div>
      ) : null}
      <div>
        <FieldLabel htmlFor={`${id}-name`}>{t('schedule.form.name')}</FieldLabel>
        <Input id={`${id}-name`} data-first="" maxLength={MAX_SCHEDULE_NAME_CHARS} value={form.name} onChange={(event) => form.setName(event.target.value)}
          placeholder={t(trigger === 'webhook' ? 'automation.form.namePlaceholder' : 'schedule.form.namePlaceholder')} />
      </div>
      {webhookCreation ? null : (
        <div>
          <FieldLabel htmlFor={`${id}-prompt`} hint={t(trigger === 'webhook' ? 'automation.form.promptHint' : 'automations.form.prompt.hint')}>{t('schedule.form.prompt')}</FieldLabel>
          <TextArea id={`${id}-prompt`} rows={13} maxLength={MAX_SCHEDULE_PROMPT_CHARS} value={form.prompt} onChange={(event) => form.setPrompt(event.target.value)} placeholder={t('automations.form.prompt.placeholder')} />
        </div>
      )}
    </>
  )
}

function CalendarPart({ form, id }: { form: ScheduleFormModel; id: string }) {
  const t = useTranslate()
  const { kind, intervalUnit, cron, windows } = form
  const whole = (value: number | null) => (value === null ? '' : String(Math.trunc(value)))
  return (
    <>
      <Segmented label={t('schedule.form.cadence')} value={kind} onChange={form.setKind} className="self-start" options={[
        { value: 'interval', label: t('schedule.form.kind.interval') },
        { value: 'windows', label: t('schedule.form.kind.windows') },
        { value: 'cron', label: t('schedule.form.kind.cron') },
        { value: 'once', label: t('schedule.form.kind.once') },
      ]} />
      {kind === 'interval' ? (
        <div className="task-words">
          {t('schedule.form.every')}
          <NumberField id={`${id}-interval`} label={t('schedule.form.every')} className="task-number" value={Number(form.intervalValue)} min={1} max={MAX_SCHEDULE_INTERVAL_MINUTES / UNIT_MINUTES[intervalUnit]}
            onChange={(value) => form.setIntervalValue(whole(value))} />
          <Select className="task-unit" placeholder={t('schedule.form.unit')} value={intervalUnit} onChange={form.setIntervalUnit} options={[
            { value: 'minutes', label: t('schedule.form.unit.minutes') },
            { value: 'hours', label: t('schedule.form.unit.hours') },
            { value: 'days', label: t('schedule.form.unit.days') },
          ]} />
        </div>
      ) : null}
      {kind === 'cron' ? (
        <div>
          <FieldLabel htmlFor={`${id}-cron`} hint={t('automations.form.cron.hint')}>{t('schedule.form.cron')}</FieldLabel>
          <Input id={`${id}-cron`} kind="code" value={cron} invalid={form.nextRun === null} onChange={(event) => form.setCron(event.target.value)} />
          <div className="task-presets">
            {CRON_PRESETS.map((preset) => (
              <Button key={preset.expression} type="button" size="low" variant={preset.expression === cron ? 'secondary' : 'ghost'} aria-pressed={preset.expression === cron} onClick={() => form.setCron(preset.expression)}>{t(preset.labelKey)}</Button>
            ))}
          </div>
        </div>
      ) : null}
      {kind === 'windows' ? <WindowsField id={`${id}-rule`} value={windows} onChange={form.setWindows} /> : null}
      {kind === 'once' ? (
        <div>
          <FieldLabel htmlFor={`${id}-once`}>{t('schedule.form.onceAt')}</FieldLabel>
          <span className="task-date"><Input id={`${id}-once`} type="datetime-local" value={form.onceAt} invalid={form.nextRun === null} onChange={(event) => form.setOnceAt(event.target.value)} /></span>
        </div>
      ) : null}
      <NextRuns form={form} />
    </>
  )
}

/** What the cadence makes: the runs to come, or what is wrong. A window says its own under itself. */
function NextRuns({ form }: { form: ScheduleFormModel }) {
  const t = useTranslate()
  const { kind, cadence, nextRun, upcoming, windows, cronHuman } = form
  if (!cadence || nextRun === null) {
    return kind === 'windows' ? null : (
      <p role="alert" className="task-say" data-tone="critical"><TriangleAlert size={14} aria-hidden />{
        kind === 'interval' ? t('schedule.form.intervalInvalid', { max: MAX_SCHEDULE_INTERVAL_MINUTES / 1440 })
          : kind === 'cron' ? t('archiving.schedule.invalid')
            : t(cadence ? 'schedule.form.oncePast' : 'automations.form.once.none')
      }</p>
    )
  }
  if (kind === 'interval' || kind === 'once') return (
    <p role="status" className="task-say"><CalendarClock size={14} aria-hidden />{kind === 'once' ? t('automations.form.once.only') : t('automations.form.interval.next', { when: formatDayTime(nextRun) })}</p>
  )
  const drawn = kind === 'windows' && windows.rules.some((rule) => rule.mode === 'random' || rule.jitter.trim())
  const zone = kind === 'cron' ? deviceTimeZone() : windows.timeZone
  return (
    <div className="task-next">
      <div>
        <span>{t('automations.form.upcoming')}</span>
        {kind === 'cron' ? <InfoHint label={t('automations.form.upcoming')}>{t('automations.form.upcoming.cron')}</InfoHint> : null}
        {kind === 'cron' && cronHuman ? <span className="task-next-human">{cronHuman}</span> : null}
        {drawn ? <Button type="button" size="low" variant="ghost" className="ml-auto" icon={<Shuffle size={14} />} onClick={() => form.setWindows({ ...windows, seed: newScheduleSeed() })}>{t('schedule.windows.redraw')}</Button> : null}
      </div>
      <ul aria-label={kind === 'windows' && zone !== homeTimeZone() ? t('schedule.windows.upcoming', { zone }) : t('automations.form.upcoming')}>
        {upcoming.map((run) => <li key={run}>{formatDayTime(run, zone)}</li>)}
      </ul>
    </div>
  )
}

function SafeguardsPart({ form }: { form: ScheduleFormModel }) {
  const t = useTranslate()
  const { task, project, trigger, overlap, decisionSettings } = form
  const webhook = trigger === 'webhook'
  return (
    <>
      <FormLine label={t('automations.task.limit')} hint={t('automations.form.limit.hint')}>
        <NumberField label={t('automations.task.limit')} className="task-amount" unit={t('automations.form.unit.min')} value={Number(form.maxDuration)} min={MIN_SCHEDULE_DURATION_MINUTES} max={MAX_SCHEDULE_DURATION_MINUTES}
          onChange={(minutes) => form.setMaxDuration(String(Math.trunc(minutes ?? MIN_SCHEDULE_DURATION_MINUTES)))} />
      </FormLine>
      <FormLine label={t('automations.form.overlap')}>
        <Select className="task-choice" placeholder={t('automations.form.overlap')} value={overlap} onChange={form.setOverlap} options={[
          { value: 'skip', label: t('automations.form.overlap.skip'), hint: t(webhook ? 'automation.form.overlap.skipHint' : 'schedule.form.overlap.skipHint') },
          { value: 'wait', label: t('automations.form.overlap.wait'), hint: t(webhook ? 'automation.form.overlap.waitHint' : 'schedule.form.overlap.waitHint') },
        ]} />
      </FormLine>
      {/* Decisions wait in a project's Activity: a personal task has none to ask in. */}
      {project ? (
        <FormLine label={t('automations.form.decide')} hint={t('automations.form.decide.hint')}>
          <Switch label={t('automations.form.decide')} checked={decisionSettings.decisionsEnabled} onCheckedChange={(decisionsEnabled) => form.setDecisionSettings({ ...decisionSettings, decisionsEnabled })} />
        </FormLine>
      ) : null}
      {project && decisionSettings.decisionsEnabled ? (
        <FormLine label={t('automations.form.decide.wait')}>
          <NumberField label={t('automations.form.decide.wait')} className="task-amount" unit={t('automations.form.unit.hours')} value={decisionSettings.decisionMaxHours} min={1} max={MAX_DECISION_HOURS}
            onChange={(hours) => form.setDecisionSettings({ ...decisionSettings, decisionMaxHours: Math.trunc(hours ?? 1) })} />
        </FormLine>
      ) : null}
      {webhook ? null : (
        <CheckSection projectId={project?.id ?? null} taskId={task?.id} script={form.checkScript} timeout={form.checkTimeout} onScriptChange={form.setCheckScript} onTimeoutChange={form.setCheckTimeout} />
      )}
    </>
  )
}

import { useMemo, useState } from 'react'
import {
  AUTOMATION_TEMPLATES,
  DEFAULT_CHECK_TIMEOUT_SECONDS,
  DEFAULT_DECISION_SETTINGS,
  DEFAULT_SCHEDULE_DURATION_MINUTES,
  MAX_CHECK_TIMEOUT_SECONDS,
  MAX_SCHEDULE_DURATION_MINUTES,
  MIN_CHECK_TIMEOUT_SECONDS,
  MIN_SCHEDULE_DURATION_MINUTES,
  nextScheduleRun,
  scheduleCadenceSchema,
  upcomingScheduleRuns,
  type AgentConfig,
  type AgentKind,
  type AutomationTemplateId,
  type DecisionSettings,
  type ProjectDto,
  type ScheduleCadence,
  type ScheduledTaskDto,
  type ScheduleOverlapPolicy,
} from '@sillage/protocol'
import { useAgentSettings } from '../chat/agent-settings'
import { decisionSettingsValid } from '../decisions/DecisionSettingsField'
import { useConversationAgent } from '../../lib/agents'
import { TEMPLATE_LABELS } from '../../lib/automations'
import { startingConfig } from '../../lib/card-launch'
import { cronToHuman } from '../../lib/cron'
import { fromLocalInput, toLocalInput } from '../../lib/dates'
import { locale, useTranslate, type MessageKey } from '../../lib/i18n'
import { useCreateSchedule, useUpdateSchedule, type ScheduleInput } from '../../lib/schedules'
import { useUserSettings } from '../../lib/user-settings'
import { windowsCandidate, windowsDraftFrom, type WindowsDraft } from './windows-draft'

export type CadenceKind = Exclude<ScheduleCadence['kind'], 'webhook'>
export type FormSection = 'request' | 'calendar' | 'agent' | 'safeguards'
export type IntervalUnit = 'minutes' | 'hours' | 'days'
export type FormTemplate = AutomationTemplateId | 'generic'
type Trigger = 'schedule' | 'webhook'

export const SECTION_LABELS: Record<FormSection, MessageKey> = {
  request: 'schedule.form.section.request',
  calendar: 'schedule.form.section.calendar',
  agent: 'schedule.form.section.agent',
  safeguards: 'schedule.form.section.safeguards',
}

export const CRON_PRESETS: { labelKey: MessageKey; expression: string }[] = [
  { labelKey: 'schedule.form.preset.hourly', expression: '0 * * * *' },
  { labelKey: 'schedule.form.preset.daily', expression: '0 9 * * *' },
  { labelKey: 'schedule.form.preset.weekdays', expression: '0 9 * * 1-5' },
  { labelKey: 'schedule.form.preset.weekly', expression: '0 9 * * 1' },
]

const UNIT_MINUTES: Record<IntervalUnit, number> = { minutes: 1, hours: 60, days: 1440 }

function splitInterval(minutes: number): { value: string; unit: IntervalUnit } {
  if (minutes % 1440 === 0) return { value: String(minutes / 1440), unit: 'days' }
  if (minutes % 60 === 0) return { value: String(minutes / 60), unit: 'hours' }
  return { value: String(minutes), unit: 'minutes' }
}

export interface ScheduleFormProps {
  /** Null for a personal task, outside every project. */
  project: ProjectDto | null
  /** Task being edited, absent during creation. */
  task?: ScheduledTaskDto
  /** Opened from all projects: where a new one may go besides « personal ». The window then asks it first. */
  places?: ProjectDto[]
  onClose: () => void
  /** Created webhook automation: its host opens the configuration page. */
  onCreated?: (task: ScheduledTaskDto) => void
}

/**
 * What an automation is written with, whatever the screen draws it on: the fields, what they make
 * together (its cadence, its next runs, what is still missing) and the request that saves it. The
 * CLI's settings are the composer's (useAgentSettings): tasks are conversations written in advance,
 * and separate model or permission lists would diverge.
 */
export function useScheduleForm({ project: opened, task, places, onClose, onCreated }: ScheduleFormProps) {
  const t = useTranslate()
  const [project, setProject] = useState(opened)
  const [section, setSection] = useState<FormSection>('request')
  const create = useCreateSchedule(project?.id ?? null)
  const update = useUpdateSchedule()
  const mutation = task ? update : create
  const { data: userSettings } = useUserSettings()

  const [name, setName] = useState(task?.name ?? '')
  const [prompt, setPrompt] = useState(task?.prompt ?? '')
  // Choose schedule versus webhook only at creation: one has a time, the other an address and log,
  // and the server forbids conversion.
  const [trigger, setTrigger] = useState<Trigger>(task?.cadence.kind === 'webhook' ? 'webhook' : 'schedule')
  const [template, setTemplate] = useState<FormTemplate>('github_issue_label')
  const [kind, setKind] = useState<CadenceKind>(task && task.cadence.kind !== 'webhook' ? task.cadence.kind : 'interval')
  const initialInterval = splitInterval(task?.cadence.kind === 'interval' ? task.cadence.minutes : 1440)
  const [intervalValue, setIntervalValue] = useState(initialInterval.value)
  const [intervalUnit, setIntervalUnit] = useState<IntervalUnit>(initialInterval.unit)
  const [cron, setCron] = useState(task?.cadence.kind === 'cron' ? task.cadence.expression : '0 9 * * 1')
  const [onceAt, setOnceAt] = useState(() =>
    toLocalInput(task?.cadence.kind === 'once' ? task.cadence.at : Date.now() + 60 * 60_000),
  )
  const [windows, setWindows] = useState<WindowsDraft>(() => windowsDraftFrom(task?.cadence.kind === 'windows' ? task.cadence : null))
  const [agent, setAgent] = useState<AgentKind>(task?.agent ?? 'claude')
  const [edited, setEdited] = useState<AgentConfig | null>(task?.config ?? null)
  const [maxDuration, setMaxDuration] = useState(String(task?.maxDurationMinutes ?? DEFAULT_SCHEDULE_DURATION_MINUTES))
  const [overlap, setOverlap] = useState<ScheduleOverlapPolicy>(task?.overlapPolicy ?? 'skip')
  const [decisionSettings, setDecisionSettings] = useState<DecisionSettings>({
    decisionsEnabled: task?.decisionsEnabled ?? DEFAULT_DECISION_SETTINGS.decisionsEnabled,
    decisionMaxHours: task?.decisionMaxHours ?? DEFAULT_DECISION_SETTINGS.decisionMaxHours,
  })
  const [checkScript, setCheckScript] = useState<string | null>(task?.check?.script ?? null)
  const [checkTimeout, setCheckTimeout] = useState(String(task?.check?.timeoutSeconds ?? DEFAULT_CHECK_TIMEOUT_SECONDS))

  const templatePrompt = (id: FormTemplate) =>
    id === 'generic' ? '' : (AUTOMATION_TEMPLATES.find((entry) => entry.id === id)?.prompt[locale() === 'fr' ? 'fr' : 'en'] ?? '')
  const templateName = (id: FormTemplate) => (id === 'generic' ? '' : t(TEMPLATE_LABELS[id].name))

  // Create webhooks with template and name only. Triggers, session, prompt, and safeguards belong
  // on the page where real calls can test them. Forms create; pages configure.
  const webhookCreation = trigger === 'webhook' && !task

  const chooseTrigger = (next: Trigger) => {
    setTrigger(next)
    if (next === 'webhook' && !name.trim()) setName(templateName(template))
  }

  const chooseTemplate = (next: FormTemplate) => {
    // Follow the template name until manually edited.
    if (!name.trim() || name === templateName(template)) setName(templateName(next))
    setTemplate(next)
  }

  // What a new conversation would start with. Discard configurations from other CLIs rather than
  // converting.
  const defaults = startingConfig(project ?? undefined, userSettings, agent)
  const config = edited?.agent === agent ? edited : defaults
  const { refusal, usable } = useConversationAgent(agent)
  const { groups, catalogError } = useAgentSettings({ config, onConfigChange: setEdited, probeModels: usable })

  const cadence = useMemo((): ScheduleCadence | null => {
    if (trigger === 'webhook') return { kind: 'webhook' }
    const candidate =
      kind === 'interval'
        ? { kind, minutes: Number(intervalValue) * UNIT_MINUTES[intervalUnit] }
        : kind === 'cron'
          ? { kind, expression: cron.trim() }
          : kind === 'windows'
            ? windowsCandidate(windows)
            : { kind, at: fromLocalInput(onceAt) }
    const parsed = scheduleCadenceSchema.safeParse(candidate)
    return parsed.success ? parsed.data : null
  }, [trigger, kind, intervalValue, intervalUnit, cron, onceAt, windows])

  // Same calculation as the daemon: preview matches arming except timezone, since cron hours follow
  // server time.
  const nextRun = useMemo(() => (cadence ? nextScheduleRun(cadence, Date.now(), task?.lastRunAt ?? null) : null), [cadence, task?.lastRunAt])
  // Neither windows nor a cron pattern show what they mean by one date.
  const upcoming = useMemo(() => (cadence?.kind === 'windows' || cadence?.kind === 'cron' ? upcomingScheduleRuns(cadence, Date.now(), 6) : []), [cadence])
  const cronHuman = useMemo(() => (kind === 'cron' ? cronToHuman(cron, locale()) : null), [kind, cron])

  const duration = Number(maxDuration)
  const durationValid =
    Number.isInteger(duration) && duration >= MIN_SCHEDULE_DURATION_MINUTES && duration <= MAX_SCHEDULE_DURATION_MINUTES
  const timeoutSeconds = Number(checkTimeout)
  // Empty script means no check; timeout must be readable.
  const checkValid =
    trigger !== 'schedule' ||
    checkScript === null ||
    !checkScript.trim() ||
    (Number.isInteger(timeoutSeconds) && timeoutSeconds >= MIN_CHECK_TIMEOUT_SECONDS && timeoutSeconds <= MAX_CHECK_TIMEOUT_SECONDS)
  const valid = webhookCreation
    ? Boolean(name.trim())
    : Boolean(name.trim() && prompt.trim() && cadence && durationValid && checkValid && decisionSettingsValid(decisionSettings) && (trigger === 'webhook' || nextRun !== null))

  const submit = () => {
    if (!valid || !cadence || mutation.isPending) return
    const input: ScheduleInput = webhookCreation
      ? {
          name: name.trim(),
          agent,
          config,
          // Template prompt edited later on the page alongside a real call.
          prompt: templatePrompt(template) || t('automation.form.genericPrompt'),
          cadence,
          // Webhooks receive bursts: queue calls rather than lose them during active sessions.
          overlapPolicy: 'wait',
          maxDurationMinutes: DEFAULT_SCHEDULE_DURATION_MINUTES,
          webhook: { template: template === 'generic' ? undefined : template },
        }
      : {
          name: name.trim(),
          agent,
          config,
          prompt: prompt.trim(),
          cadence,
          overlapPolicy: overlap,
          maxDurationMinutes: duration,
          ...decisionSettings,
          // Webhooks have their own page script; this one applies only to schedules.
          ...(trigger === 'schedule'
            ? {
                checkScript: checkScript?.trim() ? checkScript : null,
                ...(checkScript?.trim() ? { checkTimeoutSeconds: timeoutSeconds } : {}),
              }
            : {}),
        }
    if (task) update.mutate({ id: task.id, ...input }, { onSuccess: onClose })
    else {
      create.mutate(input, {
        onSuccess: (created) => {
          onClose()
          if (trigger === 'webhook') onCreated?.(created)
        },
      })
    }
  }

  const sections: FormSection[] = trigger === 'schedule'
    ? ['request', 'calendar', 'agent', 'safeguards']
    : ['request', 'agent', 'safeguards']
  const invalidSection: FormSection | null = !name.trim() || (!webhookCreation && !prompt.trim()) ? 'request'
    : !cadence || (trigger === 'schedule' && nextRun === null) ? 'calendar'
      : !durationValid || !checkValid || !decisionSettingsValid(decisionSettings) ? 'safeguards' : null

  // What closing would lose. A choice in a list counts as much as a letter typed.
  const written = JSON.stringify([name, prompt, trigger, template, kind, intervalValue, intervalUnit, cron, onceAt, windows, agent, edited, maxDuration, overlap, decisionSettings, checkScript, checkTimeout, project?.id])
  const [first] = useState(written)

  return {
    task, project, places,
    /** Moves a new automation; what belongs to a project only does not follow it out of one. */
    setProject: (next: ProjectDto | null) => {
      setProject(next)
      if (!next) setDecisionSettings((now) => ({ ...now, decisionsEnabled: false }))
    },
    section, setSection, sections, invalidSection,
    name, setName, prompt, setPrompt,
    trigger, chooseTrigger, webhookCreation, template, chooseTemplate,
    kind, setKind, intervalValue, setIntervalValue, intervalUnit, setIntervalUnit, cron, setCron, cronHuman, onceAt, setOnceAt, windows, setWindows,
    cadence, nextRun, upcoming,
    agent, setAgent, config,
    /** What a new conversation would start with on the same agent. */
    start: defaults,
    groups, catalogError, refusal,
    maxDuration, setMaxDuration, durationValid, overlap, setOverlap, decisionSettings, setDecisionSettings,
    checkScript, setCheckScript, checkTimeout, setCheckTimeout,
    valid, dirty: written !== first, busy: mutation.isPending, error: mutation.isError ? mutation.error.message : null, submit,
  }
}

export type ScheduleFormModel = ReturnType<typeof useScheduleForm>

import {
  Bot,
  Check,
  Code2,
  Copy,
  Eye,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Webhook,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  MAX_AUTOMATION_RULES,
  MAX_AUTOMATION_RUNS_PER_HOUR,
  MAX_SCHEDULE_DURATION_MINUTES,
  MAX_SCHEDULE_NAME_CHARS,
  MIN_SCHEDULE_DURATION_MINUTES,
  evaluateConditions,
  valueText,
  type AgentConfig,
  type AgentKind,
  type AutomationRule,
  type ProjectDto,
  type RuleResult,
  type ScheduleOverlapPolicy,
  type ScheduledTaskDto,
  type WebhookAutomationDto,
  type WebhookSettings,
  type WebhookVerification,
} from '@sillage/protocol'
import { AgentSelect } from '../components/AgentSelect'
import { BackLink } from '../components/BackLink'
import { NavColumnUnfoldButton } from '../components/NavColumnUnfoldButton'
import { PageLoading } from '../components/PageLoading'
import { BarRow, PhoneScreen } from '../components/phone/PhoneScreen'
import { useAgentSettings } from '../components/chat/agent-settings'
import { ConditionsEditor } from '../components/automation/ConditionsEditor'
import { ScriptEditor } from '../components/automation/ScriptEditor'
import { AutomationJournal, TestBench, type BenchCall } from '../components/automation/TestBench'
import { GroupField } from '../components/schedule/GroupField'
import { DecisionSettingsField, decisionSettingsValid } from '../components/decisions/DecisionSettingsField'
import { Badge, Banner, Button, Card, CardBody, CardHeader, ConfirmDialog, EmptyState, Field, IconButton, InfoHint, ScreenButton, ScreenHeader, Select, TabStrip, cx } from '../components/ui'
import { useConversationAgent } from '../lib/agents'
import { automationSamples } from '../lib/automation-samples'
import { startingConfig } from '../lib/card-launch'
import {
  TEMPLATE_LABELS,
  absoluteHookUrl,
  benchEvent,
  formatHeaders,
  parseHeaders,
  useDeliveries,
  useDelivery,
  useRevealSecret,
  useRotateWebhook,
  useTestWebhook,
  useUpdateWebhook,
} from '../lib/automations'
import { useCopy } from '../lib/clipboard'
import { formatDateTime } from '../lib/dates'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { usePhoneBack, useWaitingElsewhere } from '../lib/phone-nav'
import { useProjects } from '../lib/projects'
import { useAutomationPaths, useSchedules, useUpdateSchedule } from '../lib/schedules'
import { ScheduleTaskPage } from './SchedulePage'
import { useUnreadableNotice } from '../lib/unreadable'
import { useUserSettings } from '../lib/user-settings'
import { usePhoneLayout } from '../lib/viewport'
import { NotificationMuteToggle } from '../components/notifications/NotificationMuteToggle'

const CONFIG_SECTIONS = ['connection', 'trigger', 'prompt', 'agent', 'guards'] as const
type ConfigSection = (typeof CONFIG_SECTIONS)[number]
const SECTION_LABELS: Record<ConfigSection, MessageKey> = {
  connection: 'automation.navigation.connection',
  trigger: 'automation.navigation.trigger',
  prompt: 'automation.prompt.title',
  agent: 'draft.cli.legend',
  guards: 'automation.step.guards',
}
const VIEWS = ['configuration', 'test', 'history'] as const

function settingsOf(webhook: WebhookAutomationDto): WebhookSettings {
  const { verification, deliveryHeader, conditions, script, subjectPath, markerPaths, maxRunsPerHour } = webhook
  return { verification, deliveryHeader, conditions, script, subjectPath, markerPaths, maxRunsPerHour }
}

/** What the session created by a call receives: CLI, settings and instructions. */
interface SessionDraft {
  agent: AgentKind
  config: AgentConfig
  maxDurationMinutes: number
  overlapPolicy: ScheduleOverlapPolicy
  prompt: string
  decisionsEnabled: boolean
  decisionMaxHours: number
}

function sessionOf(task: ScheduledTaskDto): SessionDraft {
  return {
    agent: task.agent,
    config: task.config,
    maxDurationMinutes: task.maxDurationMinutes,
    overlapPolicy: task.overlapPolicy,
    prompt: task.prompt,
    decisionsEnabled: task.decisionsEnabled,
    decisionMaxHours: task.decisionMaxHours,
  }
}

/** Initial test-bench example: template example, otherwise the first non-ping call. */
function initialSample(template: WebhookAutomationDto['template']) {
  const samples = automationSamples()
  return samples.find((sample) => template && sample.templates.includes(template) && sample.id !== 'github_ping') ?? samples[0]!
}

function sampleCall(id: string): BenchCall {
  const sample = automationSamples().find((entry) => entry.id === id) ?? automationSamples()[0]!
  return {
    source: { kind: 'sample', id: sample.id },
    headersText: formatHeaders(sample.headers),
    body: JSON.stringify(sample.payload, null, 2),
    edited: false,
    truncated: false,
  }
}

/**
 * Webhook automation page: focused configuration sections beside a persistent test bench.
 *
 * The bench holds a sample or real call and reports what the automation would do with current
 * settings, including drafts: verdict, rendered prompt and script. Configure on one side,
 * verify on the other without launching anything. The verdict comes from the server, which
 * evaluates the next real call identically.
 */
/**
 * An automation's own page, inside its project or in the Automations space: a webhook's
 * configuration, or a scheduled task with its history. Notifications and the palette lead here.
 */
export function AutomationPage() {
  const { taskId } = useParams()
  const t = useTranslate()
  const paths = useAutomationPaths()
  const { data: schedules, isPending } = useSchedules()
  const unreadable = useUnreadableNotice('schedules')
  const task = schedules?.find((entry) => entry.id === taskId)

  const phone = usePhoneLayout()
  if (isPending) return phone ? <PageLoading /> : <p className="p-6 text-sm text-ink-faint">{t('schedule.loading')}</p>
  if (!task && phone) return <PhoneScreen title={t('schedule.title')}><EmptyState alone icon={<Webhook />} title={unreadable ?? t('automation.notFound')} /></PhoneScreen>
  if (!task) {
    return (
      <div className="p-6">
        <EmptyState
          icon={<Webhook size={22} />}
          title={unreadable ?? t('automation.notFound')}
          action={<Link className="text-sm text-accent hover:underline" to={paths.list}>{t('automation.back')}</Link>}
        />
      </div>
    )
  }
  if (!task.webhook) return <ScheduleTaskPage key={task.id} task={task} />
  return <AutomationEditor key={task.id} task={task} webhook={task.webhook} />
}

function AutomationEditor({ task, webhook }: { task: ScheduledTaskDto; webhook: WebhookAutomationDto }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const back = usePhoneBack()
  const waiting = useWaitingElsewhere()
  const paths = useAutomationPaths()
  const [params, setParams] = useSearchParams()
  const view = VIEWS.find((value) => value === params.get('view')) ?? 'configuration'
  const section = CONFIG_SECTIONS.find((value) => value === params.get('section')) ?? 'connection'
  const navigate = (nextView: (typeof VIEWS)[number], nextSection = section) => {
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.set('view', nextView)
      next.set('section', nextSection)
      return next
    })
  }
  const sectionSearch = (nextView: (typeof VIEWS)[number], nextSection = section) => {
    const next = new URLSearchParams(params)
    next.set('view', nextView)
    next.set('section', nextSection)
    return `?${next}`
  }
  const { data: projects } = useProjects()
  const project = projects?.find((entry) => entry.id === task.projectId)
  const updateTask = useUpdateSchedule()
  const updateHook = useUpdateWebhook(task.id)

  // One draft for the whole page: webhook and session settings, saved together.
  // This allows testing everything before changing anything.
  const [baseline, setBaseline] = useState(() => ({ settings: settingsOf(webhook), session: sessionOf(task) }))
  const [settings, setSettings] = useState(baseline.settings)
  const [session, setSession] = useState(baseline.session)
  const settingsDirty = JSON.stringify(settings) !== JSON.stringify(baseline.settings)
  const sessionDirty = JSON.stringify(session) !== JSON.stringify(baseline.session)
  const dirty = settingsDirty || sessionDirty

  // External changes (another tab or agent) replace untouched drafts; an edited
  // draft is never overwritten.
  const server = JSON.stringify({ settings: settingsOf(webhook), session: sessionOf(task) })
  useEffect(() => {
    if (dirty) return
    const next = JSON.parse(server) as { settings: WebhookSettings; session: SessionDraft }
    setBaseline(next)
    setSettings(next.settings)
    setSession(next.session)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server])

  const patch = (change: Partial<WebhookSettings>) => setSettings((current) => ({ ...current, ...change }))
  const patchSession = (change: Partial<SessionDraft>) => setSession((current) => ({ ...current, ...change }))
  const prompt = session.prompt
  const setPrompt = (value: string) => patchSession({ prompt: value })

  // --- Test bench ---
  const deliveries = useDeliveries(task.id)
  const list = deliveries.data ?? []
  const [bench, setBench] = useState<BenchCall>(() => sampleCall(initialSample(webhook.template).id))
  // Once users choose or edit the bench call, nothing replaces it automatically.
  const touched = useRef(false)
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const loading = useDelivery(task.id, loadingId)

  const loadSample = (id: string) => {
    touched.current = true
    setLoadingId(null)
    setBench(sampleCall(id))
  }
  const loadDelivery = (id: string) => {
    touched.current = true
    setLoadingId(id)
  }
  useEffect(() => {
    const detail = loading.data
    if (!detail || detail.id !== loadingId) return
    setBench({
      source: { kind: 'delivery', id: detail.id },
      headersText: formatHeaders(detail.event.headers),
      body: detail.event.body,
      edited: false,
      truncated: detail.truncated,
    })
    setLoadingId(null)
  }, [loading.data, loadingId])

  // Once a real call arrives, test that first: it shows what the service actually
  // sends, better than an example.
  const latest = list.find((row) => row.verdict !== 'unauthorized')
  useEffect(() => {
    if (touched.current || !latest) return
    touched.current = true
    setLoadingId(latest.id)
  }, [latest])

  const call = useMemo(() => ({ headers: parseHeaders(bench.headersText).headers, body: bench.body }), [bench.headersText, bench.body])
  const event = useMemo(() => benchEvent(call), [call])
  const local = useMemo(() => evaluateConditions(settings.conditions, event), [event, settings.conditions])

  // Server-side test of current settings against the bench call: scripts and session
  // markers can only be evaluated there. Debounced to avoid running on each keystroke.
  const { mutate: runTest, data: tested, isPending: testPending, error: testError } = useTestWebhook(task.id)
  const testKey = JSON.stringify({ call, settings, prompt })
  useEffect(() => {
    const timer = setTimeout(() => {
      const input = JSON.parse(testKey) as { call: typeof call; settings: WebhookSettings; prompt: string }
      runTest(input)
    }, 350)
    return () => clearTimeout(timer)
  }, [testKey, runTest])

  const promptRef = useRef<HTMLTextAreaElement>(null)
  const triggerRef = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<'prompt' | 'condition' | null>(null)
  // Last cursor position in the prompt; without it, append at the end rather than
  // the beginning, where nothing indicates an intent to write.
  const cursor = useRef<{ start: number; end: number } | null>(null)
  const remember = () => {
    const area = promptRef.current
    if (area) cursor.current = { start: area.selectionStart, end: area.selectionEnd }
  }
  const insert = (path: string) => {
    pendingFocus.current = 'prompt'
    navigate('configuration', 'prompt')
    const appended = cursor.current === null
    const marker = appended && prompt && !/\s$/.test(prompt) ? ` {{${path}}}` : `{{${path}}}`
    const at = cursor.current?.start ?? prompt.length
    const end = cursor.current?.end ?? prompt.length
    setPrompt(prompt.slice(0, at) + marker + prompt.slice(end))
    cursor.current = { start: at + marker.length, end: at + marker.length }
  }
  const filterOn = (path: string, value: unknown) => {
    if (settings.conditions.rules.length >= MAX_AUTOMATION_RULES) return
    const primitive = value === null || typeof value !== 'object'
    const rule: AutomationRule = primitive && value !== null && value !== undefined
      ? { path, op: 'equals', value: valueText(value) }
      : { path, op: 'exists', value: '' }
    patch({ conditions: { ...settings.conditions, rules: [...settings.conditions.rules, rule] } })
    pendingFocus.current = 'condition'
    navigate('configuration', 'trigger')
  }

  // Router navigation may commit after the draft update. Focus only once its panel is visible.
  useLayoutEffect(() => {
    if (view !== 'configuration') return
    if (pendingFocus.current === 'prompt' && section === 'prompt') {
      promptRef.current?.focus()
      if (cursor.current) promptRef.current?.setSelectionRange(cursor.current.start, cursor.current.end)
      pendingFocus.current = null
    } else if (pendingFocus.current === 'condition' && section === 'trigger') {
      const path = settings.conditions.rules.at(-1)?.path
      const fields = triggerRef.current?.querySelectorAll<HTMLInputElement>('input')
      const added = fields ? Array.from(fields).findLast((field) => field.value === path) : undefined
      added?.focus()
      pendingFocus.current = null
    }
  }, [view, section, prompt, settings.conditions])

  const save = () => {
    if (saving || !promptValid || !decisionsValid) return
    const pending: Promise<unknown>[] = []
    if (settingsDirty) pending.push(updateHook.mutateAsync(settings))
    if (sessionDirty) pending.push(updateTask.mutateAsync({ id: task.id, ...session }))
    void Promise.all(pending).then(() => setBaseline({ settings, session })).catch(() => {
      // Mutation hooks expose the error in the persistent save bar; keep the draft for retry.
    })
  }
  const saving = updateHook.isPending || updateTask.isPending
  const saveError = updateHook.error ?? updateTask.error
  const promptValid = prompt.trim() !== ''
  const decisionsValid = decisionSettingsValid(session)
  const invalidSection = !promptValid ? 'prompt' : !decisionsValid ? 'guards' : null

  // The top of a phone's list is its bar's to give (`--screen-top`), and its end clears the home indicator.
  const padding = phone ? 'px-4 pb-4' : 'p-4 md:p-5'
  const content = phone ? 'scroll-content pt-3' : undefined
  const panel = (value: ConfigSection, children: ReactNode) => (
    <section aria-label={t(SECTION_LABELS[value])} hidden={section !== value}
      className={cx('scroll-y min-h-0 flex-1', padding, section !== value && 'hidden')}>
      <div className={content}><div className="mx-auto flex max-w-3xl flex-col gap-4">{children}</div></div>
    </section>
  )

  const about = [project?.name ?? (task.projectId === null ? t('schedule.personal.one') : null), webhook.template ? t(TEMPLATE_LABELS[webhook.template].title) : null].filter(Boolean).join(' · ')

  return (
    <div className={phone ? 'screen' : 'flex h-full min-h-0 flex-col'} data-screen={phone ? '' : undefined}>
      {phone ? (
        <ScreenHeader title={<NameField task={task} />} detail={<span className="truncate">{about}</span>} back={back} waiting={waiting}
          actions={<>
            <ScreenButton label={t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')} disabled={updateTask.isPending} onClick={() => updateTask.mutate({ id: task.id, enabled: !task.enabled })}>{task.enabled ? <Pause /> : <Play />}</ScreenButton>
            <NotificationMuteToggle taskId={task.id} ownerId={task.userId} />
          </>}>
          <BarRow>
            <TabStrip look="segments" label={t('automation.navigation.views')} value={view} items={VIEWS.map((value) => ({ value, label: t(`automation.navigation.${value}`), to: { search: sectionSearch(value) } }))} />
          </BarRow>
          {view === 'configuration' ? (
            <BarRow>
              <TabStrip look="chips" label={t('automation.navigation.sections')} value={section} items={CONFIG_SECTIONS.map((value) => ({ value, label: t(SECTION_LABELS[value]), to: { search: sectionSearch('configuration', value) } }))} />
            </BarRow>
          ) : null}
        </ScreenHeader>
      ) : <>
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-3 sm:gap-3 md:px-6">
        <NavColumnUnfoldButton />
        <BackLink to={paths.list} label={t('automation.back')} />
        <Webhook size={19} className="hidden shrink-0 text-ink-faint sm:block" />
        <div className="min-w-0 flex-1">
          <NameField task={task} />
          <p className="truncate text-xs text-ink-faint">{about}</p>
        </div>
        <span className="hidden sm:contents">
          <Badge tone={task.enabled ? 'positive' : 'neutral'}>{t(task.enabled ? 'automation.state.active' : 'automation.state.paused')}</Badge>
        </span>
        {/* On phones, reduce the action to its icon: the name needs the width. */}
        <Button
          size="sm"
          variant="ghost"
          icon={task.enabled ? <Pause size={14} /> : <Play size={14} />}
          disabled={updateTask.isPending}
          aria-label={t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')}
          onClick={() => updateTask.mutate({ id: task.id, enabled: !task.enabled })}
        >
          <span className="hidden sm:inline">{t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')}</span>
        </Button>
        <NotificationMuteToggle taskId={task.id} ownerId={task.userId} />
      </header>

      <TabStrip label={t('automation.navigation.views')} value={view} fill="even" className="shrink-0 border-b border-line px-3 md:px-6"
        items={VIEWS.map((value) => ({ value, label: t(`automation.navigation.${value}`), to: { search: sectionSearch(value) } }))} />
      </>}
      {webhook.trippedAt ? (
        <div className={cx('shrink-0 px-4 py-2', phone && 'pt-[calc(var(--screen-top)+8px)] [&~*]:[--screen-top:0px]')}><Banner tone="caution">{t('automation.tripped', { max: webhook.maxRunsPerHour, date: formatDateTime(webhook.trippedAt) })}</Banner></div>
      ) : null}
      <div className={cx('mx-auto flex min-h-0 w-full max-w-7xl flex-1', view === 'history' && 'hidden')}>
        <div className={cx('flex min-h-0 min-w-0 flex-1 flex-col', view !== 'configuration' && 'hidden')}>
          {phone ? null : (
            <TabStrip label={t('automation.navigation.sections')} value={section} fill="even" dense className="shrink-0 border-b border-line px-3"
              items={CONFIG_SECTIONS.map((value) => ({ value, label: t(SECTION_LABELS[value]), to: { search: sectionSearch('configuration', value) } }))} />
          )}
          {panel('connection', <>
            {phone ? null : <p className="text-sm text-ink-faint">{t('automation.step.connectHint')}</p>}
            <AddressCard task={task} webhook={webhook} settings={settings} onChange={patch} />
          </>)}
          {panel('trigger', <div ref={triggerRef} className="flex flex-col gap-4">
            <ConditionsCard conditions={settings.conditions} results={local.results} onChange={(conditions) => patch({ conditions })} />
            <ScriptCard script={settings.script} onChange={(script) => patch({ script })} />
          </div>)}
          {panel('prompt', <>
            <Card>
              <CardHeader icon={<Code2 size={16} />} title={t('automation.prompt.title')} description={t('automation.prompt.description')} />
              <CardBody className="flex flex-col gap-3">
                <textarea
                  ref={promptRef}
                  rows={9}
                  value={prompt}
                  aria-label={t('automation.prompt.title')}
                  onChange={(change) => { setPrompt(change.target.value); remember() }}
                  onSelect={remember}
                  className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-[0.8125rem] text-ink outline-none transition-colors hover:border-line-strong focus:border-accent"
                />
                {!promptValid ? <Banner>{t('automation.prompt.required')}</Banner> : null}
              </CardBody>
            </Card>
          </>)}
          {panel('agent', <SessionCard project={project} session={session} onChange={patchSession} />)}
          {panel('guards', <>
            <SessionLimits session={session} personal={task.projectId === null} onChange={patchSession} />
            <GuardsCard settings={settings} onChange={patch} />
          </>)}
        </div>
        {/* The same bench stays mounted across dedicated and side-by-side views. */}
        <aside aria-label={t('automation.navigation.test')} className={cx('scroll-y min-h-0 min-w-0', padding, view === 'configuration' ? 'hidden xl:block xl:w-1/2 xl:border-l xl:border-line' : 'mx-auto w-full max-w-3xl')}>
          <div className={content}><TestBench
            taskId={task.id}
            template={webhook.template}
            deliveries={list}
            call={bench}
            onCall={(next) => { touched.current = true; setBench(next) }}
            onLoadSample={loadSample}
            onLoadDelivery={loadDelivery}
            loadingDelivery={loadingId !== null}
            event={event}
            result={tested}
            pending={testPending}
            error={testError}
            hasScript={settings.script.trim() !== ''}
            onFilter={filterOn}
            onInsert={insert}
          /></div>
        </aside>
      </div>
      <section aria-label={t('automation.navigation.history')} hidden={view !== 'history'}
        className={cx('scroll-y min-h-0 flex-1', padding, view !== 'history' && 'hidden')}>
        <div className={cx('mx-auto max-w-5xl', content)}>
          <AutomationJournal taskId={task.id} projectId={task.projectId} deliveries={list} loading={deliveries.isPending}
            onTry={(id) => { loadDelivery(id); navigate('test') }} />
        </div>
      </section>

      {dirty ? (
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-4 py-2.5 pb-safe md:px-6">
          {saveError ? <span className="mr-auto text-sm sg-notice sg-notice-critical sg-notice-message">{saveError.message}</span> : <span className="mr-auto text-sm text-ink-faint">{t('automation.unsaved')}</span>}
          <Button variant="ghost" size="sm" disabled={saving} onClick={() => { setSettings(baseline.settings); setSession(baseline.session) }}>
            {t('common.cancel')}
          </Button>
          {invalidSection ? <button type="button" className="text-sm text-accent underline underline-offset-2" onClick={() => navigate('configuration', invalidSection)}>
            {t('schedule.form.completeSection', { section: t(SECTION_LABELS[invalidSection]) })}
          </button> : null}
          <Button size="sm" disabled={saving || invalidSection !== null} onClick={save}>
            {t('automation.save')}
          </Button>
        </footer>
      ) : null}
    </div>
  )
}

/** Inline-editable name: click, Enter to save, Escape to cancel. */
function NameField({ task }: { task: ScheduledTaskDto }) {
  const t = useTranslate()
  const update = useUpdateSchedule()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(task.name)
  const commit = () => {
    const next = value.trim()
    setEditing(false)
    if (next && next !== task.name) update.mutate({ id: task.id, name: next })
    else setValue(task.name)
  }
  // The phone's bar is a heading already.
  const Heading = usePhoneLayout() ? 'span' : 'h1'

  if (editing) {
    return (
      <input
        autoFocus
        value={value}
        maxLength={MAX_SCHEDULE_NAME_CHARS}
        aria-label={t('automation.name.label')}
        onChange={(change) => setValue(change.target.value)}
        onBlur={commit}
        onKeyDown={(key) => {
          if (key.key === 'Enter') commit()
          if (key.key === 'Escape') { setValue(task.name); setEditing(false) }
        }}
        className="w-full rounded border border-accent bg-sunken px-1.5 text-base font-semibold text-ink outline-none"
      />
    )
  }
  return (
    <Heading className="block min-w-0 text-base font-semibold">
      <button
        type="button"
        onClick={() => { setValue(task.name); setEditing(true) }}
        title={t('automation.name.edit')}
        className="group/name flex max-w-full items-center gap-1.5 rounded text-left"
      >
        <span className="truncate">{task.name}</span>
        <Pencil size={13} aria-hidden className="shrink-0 text-ink-faint opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100 pointer-coarse:opacity-100" />
      </button>
    </Heading>
  )
}

/** CLI and permissions for the session opened by each accepted call. */
function SessionCard({
  project,
  session,
  onChange,
}: {
  project: ProjectDto | undefined
  session: SessionDraft
  onChange: (change: Partial<SessionDraft>) => void
}) {
  const t = useTranslate()
  const { data: userSettings } = useUserSettings()
  const { refusal, usable } = useConversationAgent(session.agent)
  const { groups, catalogError } = useAgentSettings({ config: session.config, onConfigChange: (config) => onChange({ config }), probeModels: usable })

  return (
    <Card>
      <CardHeader icon={<Bot size={16} />} title={t('automation.session.title')} description={t('automation.session.description')} />
      <CardBody className="flex flex-col gap-4">
        <AgentSelect
          value={session.agent}
          // Switching CLIs starts from its defaults: configurations cannot be converted.
          onChange={(agent) => onChange({ agent, config: startingConfig(project, userSettings, agent) })}
        />
        {refusal ? <Banner>{refusal}</Banner> : null}
        {catalogError ? <Banner tone="caution">{t('composer.catalog.unavailable')}</Banner> : null}
        <div className="grid gap-4 empty:hidden sm:grid-cols-2">
          {groups.map((group) => (
            <GroupField key={group.key} group={group} />
          ))}
        </div>
        <Banner tone="info">{t('schedule.form.unattended')}</Banner>

      </CardBody>
    </Card>
  )
}

/** Runtime limits apply to every accepted call, alongside webhook safeguards. */
function SessionLimits({ session, personal, onChange }: { session: SessionDraft; personal: boolean; onChange: (change: Partial<SessionDraft>) => void }) {
  const t = useTranslate()
  return <Card><CardBody className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('schedule.form.maxDuration')}
            hint={t('schedule.form.maxDurationHint')}
            type="number"
            min={MIN_SCHEDULE_DURATION_MINUTES}
            max={MAX_SCHEDULE_DURATION_MINUTES}
            value={String(session.maxDurationMinutes)}
            onChange={(change) => {
              const next = Number(change.target.value)
              if (Number.isInteger(next) && next >= MIN_SCHEDULE_DURATION_MINUTES && next <= MAX_SCHEDULE_DURATION_MINUTES) {
                onChange({ maxDurationMinutes: next })
              }
            }}
          />
          <Select
            label={t('schedule.form.overlap')}
            value={session.overlapPolicy}
            onChange={(overlapPolicy) => onChange({ overlapPolicy })}
            options={[
              { value: 'wait', label: t('schedule.form.overlap.wait'), hint: t('automation.form.overlap.waitHint') },
              { value: 'skip', label: t('schedule.form.overlap.skip'), hint: t('automation.form.overlap.skipHint') },
            ]}
          />
        </div>
        {/* Decisions wait in a project's Activity: a personal automation has none to ask in. */}
        {personal ? null : <DecisionSettingsField
          value={{ decisionsEnabled: session.decisionsEnabled, decisionMaxHours: session.decisionMaxHours }}
          onChange={(value) => onChange(value)}
        />}
  </CardBody></Card>
}

// --- Address -------------------------------------------------------------------------

function AddressCard({
  task,
  webhook,
  settings,
  onChange,
}: {
  task: ScheduledTaskDto
  webhook: WebhookAutomationDto
  settings: WebhookSettings
  onChange: (change: Partial<WebhookSettings>) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const url = absoluteHookUrl(webhook.url)
  const urlCopy = useCopy()
  const secretCopy = useCopy()
  const reveal = useRevealSecret(task.id)
  const rotate = useRotateWebhook(task.id)
  const [secret, setSecret] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const verification = settings.verification

  const setKind = (kind: WebhookVerification['kind']) => {
    if (kind === 'none') onChange({ verification: { kind } })
    else if (kind === 'token') onChange({ verification: { kind, header: verification.kind === 'none' ? 'x-webhook-token' : verification.header } })
    else onChange({ verification: { kind, header: 'x-hub-signature-256', algorithm: 'sha256', prefix: 'sha256=' } })
  }

  return (
    <Card>
      <CardBody className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="flex items-center gap-1 text-sm font-medium text-ink-soft">
            {t('automation.address.url')}
            {phone ? <InfoHint label={t('automation.address.url')}>{t('automation.step.connectHint')} {t('automation.address.githubHelp')}</InfoHint> : null}
          </span>
          <div className="flex items-center gap-1 rounded-md border border-line bg-sunken py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink" title={url}>{url}</code>
            <IconButton size="sm" label={t(urlCopy.state === 'copied' ? 'common.copied' : 'automation.address.copy')} onClick={() => urlCopy.copy(url)}>
              {urlCopy.state === 'copied' ? <Check size={14} /> : <Copy size={14} />}
            </IconButton>
          </div>
        </div>

        <Select
          label={t('automation.address.verification')}
          value={verification.kind}
          onChange={setKind}
          options={[
            { value: 'hmac', label: t('automation.verification.hmac'), hint: t('automation.verification.hmacHint') },
            { value: 'token', label: t('automation.verification.token'), hint: t('automation.verification.tokenHint') },
            { value: 'none', label: t('automation.verification.none'), hint: t('automation.verification.noneHint') },
          ]}
        />
        {verification.kind === 'none' ? <Banner tone="caution">{t('automation.verification.noneWarning')}</Banner> : null}
        {verification.kind !== 'none' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t('automation.verification.header')}
              kind="code"
              value={verification.header}
              onChange={(change) => onChange({ verification: { ...verification, header: change.target.value.toLowerCase() } })}
            />
            {verification.kind === 'hmac' ? (
              <Field
                label={t('automation.verification.prefix')}
                kind="code"
                value={verification.prefix}
                onChange={(change) => onChange({ verification: { ...verification, prefix: change.target.value } })}
              />
            ) : null}
          </div>
        ) : null}

        {verification.kind !== 'none' ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink-soft">{t('automation.address.secret')}</span>
            <div className="flex items-center gap-1 rounded-md border border-line bg-sunken py-1 pr-1 pl-3">
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{secret ?? '•'.repeat(32)}</code>
              {secret ? (
                <IconButton size="sm" label={t(secretCopy.state === 'copied' ? 'common.copied' : 'automation.address.copySecret')} onClick={() => secretCopy.copy(secret)}>
                  {secretCopy.state === 'copied' ? <Check size={14} /> : <Copy size={14} />}
                </IconButton>
              ) : (
                <IconButton size="sm" label={t('automation.address.reveal')} disabled={reveal.isPending} onClick={() => reveal.mutate(undefined, { onSuccess: (data) => setSecret(data.secret) })}>
                  <Eye size={14} />
                </IconButton>
              )}
            </div>
          </div>
        ) : null}

        {phone ? null : <p className="text-xs text-ink-faint">{t('automation.address.githubHelp')}</p>}
        <div>
          <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} onClick={() => setConfirming(true)}>
            {t('automation.address.rotate')}
          </Button>
        </div>
        {reveal.error ?? rotate.error ? <Banner>{(reveal.error ?? rotate.error)?.message}</Banner> : null}
      </CardBody>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('automation.address.rotateTitle')}
        confirmLabel={t('automation.address.rotateConfirm')}
        tone="critical"
        busy={rotate.isPending}
        onConfirm={() => rotate.mutate(undefined, { onSuccess: (data) => { setSecret(data.secret); setConfirming(false) } })}
      >
        <p>{t('automation.address.rotateBody')}</p>
      </ConfirmDialog>
    </Card>
  )
}

// --- Conditions ----------------------------------------------------------------------

function ConditionsCard({
  conditions,
  results,
  onChange,
}: {
  conditions: WebhookSettings['conditions']
  results: RuleResult[] | null
  onChange: (conditions: WebhookSettings['conditions']) => void
}) {
  const t = useTranslate()
  return (
    <Card>
      <CardHeader icon={<ShieldCheck size={16} />} title={t('automation.conditions.title')} description={t('automation.conditions.description')} />
      <CardBody>
        <ConditionsEditor conditions={conditions} results={results ?? []} onChange={onChange} />
      </CardBody>
    </Card>
  )
}

// --- Script --------------------------------------------------------------------------

/** Optional script editor only; results appear in the test bench. */
function ScriptCard({ script, onChange }: { script: string; onChange: (script: string) => void }) {
  const t = useTranslate()
  const enabled = script.trim() !== ''
  return (
    <Card>
      <CardHeader
        icon={<Code2 size={16} />}
        title={t('automation.script.title')}
        description={t('automation.script.description')}
        actions={
          enabled ? (
            <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => onChange('')}>{t('automation.script.remove')}</Button>
          ) : (
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => onChange(t('automation.script.starter'))}>{t('automation.script.add')}</Button>
          )
        }
      />
      {enabled ? (
        <CardBody className="flex flex-col gap-2">
          <ScriptEditor value={script} onChange={onChange} label={t('automation.script.title')} />
          <p className="text-xs text-ink-faint">{t('automation.script.benchHint')}</p>
        </CardBody>
      ) : null}
    </Card>
  )
}

// --- Safeguards ----------------------------------------------------------------------

function GuardsCard({ settings, onChange }: { settings: WebhookSettings; onChange: (change: Partial<WebhookSettings>) => void }) {
  const t = useTranslate()
  const runs = settings.maxRunsPerHour
  return (
    <Card>
      <CardBody className="flex flex-col gap-4">
        <Field
          label={t('automation.guards.subject')}
          kind="code"
          hint={t('automation.guards.subjectHint')}
          value={settings.subjectPath}
          placeholder="payload.issue.number"
          onChange={(change) => onChange({ subjectPath: change.target.value })}
        />
        <Field
          label={t('automation.guards.marker')}
          kind="code"
          hint={t('automation.guards.markerHint')}
          value={settings.markerPaths}
          placeholder="payload.comment.body"
          onChange={(change) => onChange({ markerPaths: change.target.value })}
        />
        <Field
          label={t('automation.guards.delivery')}
          kind="code"
          hint={t('automation.guards.deliveryHint')}
          value={settings.deliveryHeader}
          placeholder="x-github-delivery"
          onChange={(change) => onChange({ deliveryHeader: change.target.value.toLowerCase() })}
        />
        <Field
          label={t('automation.guards.rate')}
          hint={t('automation.guards.rateHint')}
          type="number"
          min={1}
          max={MAX_AUTOMATION_RUNS_PER_HOUR}
          value={String(runs)}
          onChange={(change) => {
            const next = Number(change.target.value)
            if (Number.isInteger(next) && next >= 1 && next <= MAX_AUTOMATION_RUNS_PER_HOUR) onChange({ maxRunsPerHour: next })
          }}
        />
      </CardBody>
    </Card>
  )
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  MAX_AUTOMATION_RULES,
  evaluateConditions,
  valueText,
  type AgentConfig,
  type AgentKind,
  type AutomationRule,
  type ScheduleOverlapPolicy,
  type ScheduledTaskDto,
  type WebhookAutomationDto,
  type WebhookSettings,
} from '@sillage/protocol'
import { automationSamples } from '../../lib/automation-samples'
import { benchEvent, formatHeaders, parseHeaders, useDeliveries, useDelivery, useTestWebhook, useUpdateWebhook } from '../../lib/automations'
import { useCarriedState } from '../../lib/carried-state'
import type { MessageKey } from '../../lib/i18n'
import { keptUnder, useKeeping } from '../../lib/kept-text'
import { useProjects } from '../../lib/projects'
import { useUpdateSchedule } from '../../lib/schedules'
import { decisionSettingsValid } from '../decisions/DecisionSettingsField'

export const CONFIG_SECTIONS = ['connection', 'trigger', 'prompt', 'agent', 'guards'] as const
export type ConfigSection = (typeof CONFIG_SECTIONS)[number]
export const SECTION_LABELS: Record<ConfigSection, MessageKey> = {
  connection: 'automation.navigation.connection',
  trigger: 'automation.navigation.trigger',
  prompt: 'automation.prompt.title',
  agent: 'draft.cli.legend',
  guards: 'automation.step.guards',
}
export const VIEWS = ['configuration', 'test', 'history'] as const
export type EditorView = (typeof VIEWS)[number]

/** Editable bench call from an example or received delivery. */
export interface BenchCall {
  source: { kind: 'sample'; id: string } | { kind: 'delivery'; id: string }
  headersText: string
  body: string
  /** Manually edited since loading. */
  edited: boolean
  /** Received body exceeded log retention and is truncated. */
  truncated: boolean
}

function settingsOf(webhook: WebhookAutomationDto): WebhookSettings {
  const { verification, deliveryHeader, conditions, script, subjectPath, markerPaths, maxRunsPerHour } = webhook
  return { verification, deliveryHeader, conditions, script, subjectPath, markerPaths, maxRunsPerHour }
}

/** What the session created by a call receives: CLI, settings and instructions. */
export interface SessionDraft {
  agent: AgentKind
  config: AgentConfig
  maxDurationMinutes: number
  overlapPolicy: ScheduleOverlapPolicy
  prompt: string
  decisionsEnabled: boolean
  decisionMaxHours: number
}

/** What was not saved when the page was left. */
interface Written {
  settings: WebhookSettings
  session: SessionDraft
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
 * A webhook automation being configured, whatever the screen draws it on: one draft for all of its
 * settings, and beside it a test bench. The bench holds a sample or a real call and says what the
 * automation would do with the settings as they are written, saved or not: verdict, rendered prompt
 * and script. The verdict comes from the server, which evaluates the next real call identically.
 */
export function useWebhookEditor(task: ScheduledTaskDto, webhook: WebhookAutomationDto) {
  const [params, setParams] = useSearchParams()
  const view = VIEWS.find((value) => value === params.get('view')) ?? 'configuration'
  const section = CONFIG_SECTIONS.find((value) => value === params.get('section')) ?? 'connection'
  const navigate = (nextView: EditorView, nextSection = section) => {
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.set('view', nextView)
      next.set('section', nextSection)
      return next
    })
  }
  const sectionSearch = (nextView: EditorView, nextSection = section) => {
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
  const written = `webhook:${task.id}`
  const [baseline, setBaseline] = useState(() => ({ settings: settingsOf(webhook), session: sessionOf(task) }))
  const [settings, setSettings] = useState(() => keptUnder<Written>(written)?.settings ?? baseline.settings)
  const [session, setSession] = useState(() => keptUnder<Written>(written)?.session ?? baseline.session)
  const settingsDirty = JSON.stringify(settings) !== JSON.stringify(baseline.settings)
  const sessionDirty = JSON.stringify(session) !== JSON.stringify(baseline.session)
  const dirty = settingsDirty || sessionDirty
  // Going to read a delivery's session, or the project's instructions, is part of writing one.
  useKeeping(written, dirty ? { settings, session } satisfies Written : undefined)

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
  const invalidSection: ConfigSection | null = !promptValid ? 'prompt' : !decisionsValid ? 'guards' : null

  /** Leads to what keeps this from being saved. */
  const complete = () => {
    if (!invalidSection) return
    if (invalidSection === 'prompt') {
      pendingFocus.current = 'prompt'
      // Already there, nothing of the page changes: the effect has nothing to wait for.
      if (view === 'configuration' && section === 'prompt') promptRef.current?.focus()
    }
    navigate('configuration', invalidSection)
  }

  return {
    task, webhook, project, view, section, navigate, sectionSearch,
    settings, patch, session, patchSession, prompt, setPrompt, promptRef, triggerRef, remember,
    dirty, undo: () => { setSettings(baseline.settings); setSession(baseline.session) },
    save, saving, saveError, promptValid, invalidSection, complete,
    /** On or off, whatever is being written: it applies at once. */
    toggling: updateTask.isPending, toggle: () => updateTask.mutate({ id: task.id, enabled: !task.enabled }),
    deliveries, list, bench, loadSample, loadDelivery, loadingDelivery: loadingId !== null,
    /** The call as somebody changes it by hand. */
    editCall: (next: BenchCall) => { touched.current = true; setBench(next) },
    event, results: local.results, tested, testPending, testError, retest: () => runTest({ call, settings, prompt }), insert, filterOn,
  }
}

export type WebhookEditorModel = ReturnType<typeof useWebhookEditor>

/** The name being given to a task, null when nobody does: in the page on a phone, in a window elsewhere. */
export const useTaskRenaming = (task: ScheduledTaskDto) => useCarriedState<string | null>(`task.name:${task.id}`, null)

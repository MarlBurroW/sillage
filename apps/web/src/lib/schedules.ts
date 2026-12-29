import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import type {
  AgentConfig,
  AutomationTemplateId,
  WebhookSettings,
  AgentKind,
  ScheduleCadence,
  ScheduleOverlapPolicy,
  ScheduleWindowRule,
  ScheduleCheckResultDto,
  ScheduledRunDto,
  ScheduledTaskDto,
  ProjectDto,
} from '@sillage/protocol'
import type { ActivityCounts } from './activity'
import { api } from './api'
import { formatDayTime } from './dates'
import { lowerFirst } from './format'
import { locale, translate, type MessageKey } from './i18n'
import { queryKeys } from './query-keys'
import { setUnreadable } from './unreadable'

/**
 * All visible scheduled tasks across projects: sidebar and scheduling page share this list filtered
 * by project. Poll because runs start and finish independently of UI requests and tasks have no
 * dedicated push channel. The first status of a new thread also triggers a refetch; see
 * `useStatusFeed`.
 */
export function useSchedules() {
  return useQuery({
    queryKey: queryKeys.schedules.root(),
    queryFn: () => api.list<ScheduledTaskDto>('/api/schedules', (count) => setUnreadable('schedules', count)),
    staleTime: 10_000,
    refetchInterval: 20_000,
  })
}

/**
 * Every run of a task that is on screen: the latest ones, which come with the task and move with it,
 * then those asked for a page at a time. A run stays once it was seen, though the task has gone on.
 */
export function useTaskRuns(task: ScheduledTaskDto) {
  const { id, runs: latest, runCount } = task
  const oldest = latest.at(-1)?.startedAt
  const older = useInfiniteQuery({
    queryKey: queryKeys.schedules.runs(id),
    // Asked for by hand only. The first page starts where the latest ones stop at that moment.
    enabled: false,
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => api.get<ScheduledRunDto[]>(`/api/schedules/${id}/runs?before=${pageParam ?? oldest}`),
    getNextPageParam: (page) => page.at(-1)?.startedAt,
    staleTime: Infinity,
  })
  const pages = older.data?.pages
  const runs = useMemo(() => {
    const known = new Map([...(pages?.flat() ?? []), ...latest].map((run) => [run.id, run]))
    return [...known.values()].sort((a, b) => b.startedAt - a.startedAt)
  }, [pages, latest])
  return {
    runs,
    total: Math.max(runCount, runs.length),
    more: runs.length < runCount,
    loading: older.isFetching,
    error: older.error,
    showMore: () => void older.fetchNextPage(),
  }
}

export interface ScheduleInput {
  /** Starting template when creating a webhook automation. */
  webhook?: { template?: AutomationTemplateId; settings?: Partial<WebhookSettings> }
  name: string
  agent: AgentKind
  config: AgentConfig
  prompt: string
  cadence: ScheduleCadence
  overlapPolicy: ScheduleOverlapPolicy
  maxDurationMinutes: number
  /** Null removes the check. */
  checkScript?: string | null
  checkTimeoutSeconds?: number
  /** The agent may request a decision, waiting at most `decisionMaxHours`. */
  decisionsEnabled?: boolean
  decisionMaxHours?: number
}

function useInvalidate() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.schedules.root() })
    // Starting a run or deleting a task also changes the thread list.
    void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
  }
}

/** Creates a task in a project, or a personal one outside every project when `projectId` is null. */
export function useCreateSchedule(projectId: string | null) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (input: ScheduleInput) =>
      api.post<ScheduledTaskDto>(projectId ? `/api/projects/${projectId}/schedules` : '/api/schedules', input),
    onSuccess: invalidate,
  })
}

export function useUpdateSchedule() {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string } & Partial<ScheduleInput & { enabled: boolean }>) =>
      api.patch<ScheduledTaskDto>(`/api/schedules/${id}`, patch),
    onSuccess: (task) => {
      // At once in the list, or its switch would go back until the list is read again.
      queryClient.setQueryData<ScheduledTaskDto[]>(queryKeys.schedules.root(), (tasks) => tasks?.map((entry) => (entry.id === task.id ? task : entry)))
      invalidate()
    },
  })
}

export function useDeleteSchedule() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/schedules/${id}`),
    onSuccess: invalidate,
  })
}

export function useRunSchedule() {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ id, skipCheck = false }: { id: string; skipCheck?: boolean }) =>
      api.post<ScheduledRunDto>(`/api/schedules/${id}/run`, { skipCheck }),
    onSuccess: (run, { id }) => {
      // At once in the list, or its key would be back for a moment, ready to start a second one.
      queryClient.setQueryData<ScheduledTaskDto[]>(queryKeys.schedules.root(), (tasks) => tasks?.map((task) => (
        task.id === id && !task.runs.some((entry) => entry.id === run.id) ? { ...task, runs: [run, ...task.runs], runCount: task.runCount + 1 } : task
      )))
      invalidate()
    },
  })
}

/** Run a check script without starting a task; cache nothing. */
export function useTestScheduleCheck(projectId: string | null) {
  return useMutation({
    mutationFn: (input: { script: string; timeoutSeconds: number; taskId?: string }) =>
      api.post<ScheduleCheckResultDto>(projectId ? `/api/projects/${projectId}/schedules/check-test` : '/api/schedules/check-test', input),
  })
}

export function useApproveScheduleCheck() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ id, script }: { id: string; script: string }) =>
      api.post<ScheduledTaskDto>(`/api/schedules/${id}/check/approve`, { script }),
    onSuccess: invalidate,
  })
}

/** How the last run that did something went: a skipped one says nothing of a task's health. */
export function lastActualRun(task: ScheduledTaskDto): ScheduledRunDto | undefined {
  return task.runs.find((run) => run.status !== 'skipped')
}

export const runFailed = (run: ScheduledRunDto | undefined) => run?.status === 'failed' || run?.status === 'timed_out'
export const runUnderWay = (run: ScheduledRunDto | undefined) => run?.status === 'running' || run?.status === 'checking'

/** The model an alias left for another, as long as the task still asks for that alias. */
export function movedModel(task: ScheduledTaskDto) {
  const run = task.runs.find((entry) => entry.modelAliasMoved)
  return run?.modelAliasMoved && (task.config.model || 'default') === run.modelAliasMoved.alias ? { ...run.modelAliasMoved, at: run.startedAt } : null
}

/** The one page of an automation: in its project, or among the personal ones. */
export const automationPath = (task: Pick<ScheduledTaskDto, 'id' | 'projectId'>) =>
  task.projectId ? `/p/${task.projectId}/schedules/${task.id}` : `/automations/${task.id}`

/** The API and the history put the latest first. A line of them reads from left to right. */
export function recentScheduleRuns(runs: readonly ScheduledRunDto[], count: number): ScheduledRunDto[] {
  return runs.slice(0, count).reverse()
}

/**
 * One-word task activity for its row state. An active run takes precedence over pause: pausing
 * during a run does not stop it, so displaying paused would hide the working session.
 */
export type ScheduleState = 'running' | 'approval' | 'paused' | 'failed' | 'done' | 'waiting'

export const SCHEDULE_STATE_LABELS: Record<ScheduleState, MessageKey> = {
  running: 'schedule.state.running',
  approval: 'schedule.state.approval',
  paused: 'schedule.state.paused',
  failed: 'schedule.state.failed',
  done: 'schedule.state.done',
  waiting: 'schedule.state.waiting',
}

export function scheduleState(task: ScheduledTaskDto): ScheduleState {
  const last = lastActualRun(task)
  if (runUnderWay(last)) return 'running'
  // Before pause: a task awaiting approval does nothing until granted, the only action needed from the viewer.
  if (task.check && !task.check.approved && !task.webhook) return 'approval'
  if (!task.enabled) return task.cadence.kind === 'once' && task.lastRunAt ? 'done' : 'paused'
  if (runFailed(last)) return 'failed'
  return 'waiting'
}

/**
 * What the Automations rail entry signals: runs in progress, and checks awaiting approval, the one
 * thing a task needs from the user before it runs again. Failures reach Notifications instead.
 */
export function automationCounts(tasks: readonly ScheduledTaskDto[] | undefined): ActivityCounts {
  const states = (tasks ?? []).map(scheduleState)
  return {
    awaiting: states.filter((state) => state === 'approval').length,
    running: states.filter((state) => state === 'running').length,
    unread: 0,
  }
}

/**
 * The personal tasks' key in the Automations space: their group, their filter (`?project=personal`)
 * and the target of `?new=personal`. No project ID can take it: those are UUIDs.
 */
export const PERSONAL_TASKS = 'personal'

/** A group of the Automations space: a project's tasks, or the personal ones (`project` null). */
export interface AutomationGroup {
  key: string
  project: ProjectDto | null
  tasks: ScheduledTaskDto[]
}

/**
 * Personal tasks first, as the account's own, then each project's tasks in the order of the project
 * list (the rail's). A task whose project the list does not hold is left out, as the palette does:
 * there would be nowhere to open it.
 */
export function tasksByProject(
  tasks: readonly ScheduledTaskDto[],
  projects: readonly ProjectDto[],
): AutomationGroup[] {
  const personal = tasks.filter((task) => task.projectId === null)
  return [
    ...(personal.length ? [{ key: PERSONAL_TASKS, project: null, tasks: personal }] : []),
    ...projects.flatMap((project) => {
      const own = tasks.filter((task) => task.projectId === project.id)
      return own.length ? [{ key: project.id, project, tasks: own }] : []
    }),
  ]
}

/** Whether a task passes the Automations space's filter: a project's ID, the personal tasks, or none (every task). */
export function inAutomationFilter(task: ScheduledTaskDto, filter: string | null): boolean {
  if (!filter) return true
  return filter === PERSONAL_TASKS ? task.projectId === null : task.projectId === filter
}

/**
 * Where the automation pages of the open space live. Inside a project they stay under it, beside
 * its column; from the Automations space they stay there, so choosing a task in that column keeps
 * the column. The project's address also serves links from elsewhere (notifications, palette).
 */
export function useAutomationPaths(): { list: string; task: (id: string) => string } {
  const { projectId } = useParams()
  const list = projectId ? `/p/${projectId}/schedules` : '/automations'
  return { list, task: (id) => `${list}/${id}` }
}

/** For the history entry of an automation opened from this list: what `useAutomationBack` reads there. */
export function useAutomationOrigin(): { from: string } | undefined {
  const { projectId } = useParams()
  const { pathname, search } = useLocation()
  return useMemo(() => (projectId ? undefined : { from: pathname + search }), [projectId, pathname, search])
}

/**
 * The list an automation's page leads back to: the one it was opened from, with its filter. A
 * project's automation has its page in that project, and whoever came from all of them would be left
 * in one. Read once: going through the page's own tabs forgets where one came from.
 */
export function useAutomationBack(): string {
  const { list } = useAutomationPaths()
  const { state } = useLocation()
  const [from] = useState(() => (state as { from?: unknown } | null)?.from)
  return typeof from === 'string' && /^\/automations(\?|$)/.test(from) ? from : list
}

function formatMinutes(minutes: number): string {
  if (minutes === 1440) return translate('schedule.cadence.everyDay')
  if (minutes === 60) return translate('schedule.cadence.everyHour')
  if (minutes === 1) return translate('schedule.cadence.everyMinute')
  if (minutes % 1440 === 0) return translate('schedule.cadence.days', { count: minutes / 1440 })
  if (minutes % 60 === 0) return translate('schedule.cadence.hours', { count: minutes / 60 })
  return translate('schedule.cadence.minutes', { count: minutes })
}

/** Name of an ISO weekday (1 = Monday) in the interface language. */
export function weekdayName(day: number, style: 'long' | 'short' | 'narrow'): string {
  // 5 January 2026 was a Monday; noon UTC keeps the date in every zone.
  return new Date(Date.UTC(2026, 0, 4 + day, 12)).toLocaleDateString(locale(), { weekday: style, timeZone: 'UTC' })
}

function describeDays(days: number[]): string | null {
  const set = days.join(',')
  if (set === '1,2,3,4,5,6,7') return null
  if (set === '1,2,3,4,5') return translate('schedule.cadence.windows.weekdays')
  if (set === '6,7') return translate('schedule.cadence.windows.weekend')
  return days.map((day) => weekdayName(day, 'short')).join(' ')
}

function describeWindowRule(rule: ScheduleWindowRule): string {
  const parts = [
    rule.mode === 'random'
      ? translate(rule.per === 'week' ? 'schedule.cadence.windows.weekly' : 'schedule.cadence.windows.daily', { count: rule.count })
      : formatMinutes(rule.minutes) + (rule.jitterMinutes ? ` ${translate('schedule.cadence.windows.jitter', { minutes: rule.jitterMinutes })}` : ''),
    rule.from === rule.to ? null : `${rule.from}–${rule.to}`,
    describeDays(rule.days),
  ]
  return parts.filter(Boolean).join(', ')
}

/** Readable cadence; the caller translates cron patterns with `cronToHuman`. */
export function describeCadence(cadence: ScheduleCadence, cronHuman: (expression: string) => string | null): string {
  if (cadence.kind === 'interval') return formatMinutes(cadence.minutes)
  if (cadence.kind === 'once') return translate('schedule.cadence.onceAt', { date: formatDayTime(cadence.at) })
  if (cadence.kind === 'webhook') return translate('schedule.cadence.webhook')
  if (cadence.kind === 'windows') {
    // One sentence: rules after the first continue it in lower case.
    return cadence.rules
      .map((rule, index) => {
        const text = describeWindowRule(rule)
        return index ? lowerFirst(text) : text
      })
      .join(' + ')
  }
  return cronHuman(cadence.expression) ?? cadence.expression
}

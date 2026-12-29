import { randomUUID } from 'node:crypto'
import { and, count, desc, eq, inArray, lt } from 'drizzle-orm'
import {
  automationWebhooks,
  conversations,
  personalWorkspaces,
  projects,
  scheduledRuns,
  scheduledTasks,
  type Db,
  type ProjectRow,
  type ScheduledRunRow,
  type ScheduledTaskRow,
} from '@sillage/db'
import {
  DEFAULT_DECISION_HOURS,
  DEFAULT_CHECK_TIMEOUT_SECONDS,
  nextScheduleRun,
  parseAgentConfig,
  scheduleCadenceSchema,
  type AgentConfig,
  type AgentKind,
  type ModelAliasMove,
  type ScheduleCadence,
  type ScheduleOverlapPolicy,
  type ScheduledRunDto,
  type ScheduledTaskDto,
} from '@sillage/protocol'
import { webhookToDto } from '../automations/webhooks.js'
import { badRequest, conflict, forbidden, notFound } from '../errors.js'
import type { ListEvents } from '../events/app-events.js'
import { scheduleChange } from './schedule-change.js'
import { removeMutes, resolveNotifications } from '../notifications/store.js'
import { createPersonalWorkspace, personalWorkspaceRoot } from '../conversations/personal-workspaces.js'
import { readStoredConfig } from '../conversations/stored-config.js'
import { requireReadableProject } from '../projects/access.js'

/**
 * A task this account may see, with its project. A project task follows its project's read rule;
 * a personal one is its creator's alone, admins included, and answers as missing to anyone else,
 * as a personal discussion does. One a newer version saved answers `schedule_unreadable`.
 */
export function readableTask(db: Db, taskId: string, userId: string): { task: ScheduledTaskRow; project: ProjectRow | null } {
  const task = db.select().from(scheduledTasks).where(eq(scheduledTasks.id, taskId)).get()
  if (!task) throw notFound('schedule_not_found', 'Scheduled task not found.')
  if (task.projectId === null && task.userId !== userId) throw notFound('schedule_not_found', 'Scheduled task not found.')
  // Archived projects included: the scheduler skips their timed runs, but their tasks can still
  // be edited and run by hand.
  const project = task.projectId === null ? null : requireReadableProject(db, task.projectId, userId, { archived: 'include' })
  readStoredConfig('schedule', task.config)
  return { task, project }
}

/** A task this account may change or run by hand: the task's creator or the project's owner. */
export function writableTask(db: Db, taskId: string, userId: string): ScheduledTaskRow {
  const { task, project } = readableTask(db, taskId, userId)
  if (task.userId !== userId && project?.ownerId !== userId) {
    throw forbidden('schedule_write_forbidden', 'Only the task creator or the project owner can change it.')
  }
  return task
}

/**
 * Where a task's runs and check work: the project root, or the personal task's own directory.
 * Throws when it is gone, which a run reports as a failed launch.
 */
export function taskDirectory(db: Db, task: Pick<ScheduledTaskRow, 'projectId' | 'workspaceId'>): string {
  if (task.projectId) {
    const project = db.select({ path: projects.workspacePath }).from(projects).where(eq(projects.id, task.projectId)).get()
    if (!project) throw new Error('The project no longer exists.')
    return project.path
  }
  const workspace = task.workspaceId
    ? db.select({ path: personalWorkspaces.path }).from(personalWorkspaces).where(eq(personalWorkspaces.id, task.workspaceId)).get()
    : undefined
  if (!workspace) throw new Error('The task directory no longer exists.')
  return workspace.path
}

/** Scheduled-task reads and writes shared by interface routes and MCP `schedule_task`; duplicate implementations would arm tasks differently. */

/** Runs included with tasks to populate history without another call. */
const RUNS_PER_TASK = 20

export function readCadence(raw: string): ScheduleCadence {
  return scheduleCadenceSchema.parse(JSON.parse(raw))
}

export function runToDto(row: ScheduledRunRow): ScheduledRunDto {
  return {
    id: row.id,
    taskId: row.taskId,
    conversationId: row.conversationId,
    trigger: row.trigger,
    status: row.status,
    scheduledFor: row.scheduledFor,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    error: row.error,
    // Always set duration after running scripts, even when killed before exit codes.
    check:
      row.checkDurationMs === null
        ? null
        : {
            exitCode: row.checkExitCode,
            stdout: row.checkOutput ?? '',
            stderr: row.checkStderr ?? '',
            durationMs: row.checkDurationMs,
          },
  }
}

/**
 * What a run's model was configured as and what it resolved to. Claude only: its aliases are the
 * ones that move between CLI generations (`haiku`, `fable`, `default`), and other CLIs report the
 * model in ways too uneven to compare. `model` is the thread's latest session: a run whose session
 * fell back to another model after a refusal reads as resolving there.
 */
function resolvedModelOf(thread: { agent: AgentKind; config: string; model: string | null }): { requested: string | null; model: string | null } {
  if (thread.agent !== 'claude' || !thread.model) return { requested: null, model: null }
  let requested: string
  try {
    requested = parseAgentConfig(thread.config).model || 'default'
  } catch {
    return { requested: null, model: null }
  }
  return { requested, model: thread.model }
}

/**
 * Runs, newest first, whose configured model resolved elsewhere than the previous run under the
 * same value: each task freezes its config, so the model only changes there when the CLI moves an
 * alias. Only the first run after the move is marked; runs without a thread are skipped over.
 */
export function aliasMoves(runs: { id: string; requested: string | null; model: string | null }[]): Map<string, ModelAliasMove> {
  const moves = new Map<string, ModelAliasMove>()
  const last = new Map<string, string>()
  for (const run of [...runs].reverse()) {
    if (!run.requested || !run.model) continue
    const previous = last.get(run.requested)
    if (previous && previous !== run.model) moves.set(run.id, { alias: run.requested, model: run.model, previous })
    last.set(run.requested, run.model)
  }
  return moves
}

/**
 * A page of a task's runs, newest first: its latest ones, or those that started before `before`. A
 * model that moved is told within the page, not across two of them.
 */
export function listTaskRuns(db: Db, taskId: string, before?: number): ScheduledRunDto[] {
  const runs = db
    .select()
    .from(scheduledRuns)
    .where(and(eq(scheduledRuns.taskId, taskId), before === undefined ? undefined : lt(scheduledRuns.startedAt, before)))
    .orderBy(desc(scheduledRuns.startedAt))
    .limit(RUNS_PER_TASK)
    .all()
  // Deleted conversations must not leave broken history links:
  // retain runs without their conversations.
  const threadIds = runs.flatMap((run) => (run.conversationId ? [run.conversationId] : []))
  const threads = new Map(
    threadIds.length > 0
      ? db
          .select({ id: conversations.id, agent: conversations.agent, config: conversations.config, model: conversations.model })
          .from(conversations)
          .where(inArray(conversations.id, threadIds))
          .all()
          .map((thread) => [thread.id, thread])
      : [],
  )
  const moves = aliasMoves(runs.map((run) => {
    const thread = run.conversationId ? threads.get(run.conversationId) : undefined
    return { id: run.id, ...(thread ? resolvedModelOf(thread) : { requested: null, model: null }) }
  }))
  return runs.map((run) => ({
    ...runToDto(run),
    conversationId: run.conversationId && threads.has(run.conversationId) ? run.conversationId : null,
    modelAliasMoved: moves.get(run.id) ?? null,
  }))
}

export function taskToDto(db: Db, row: ScheduledTaskRow, publicUrl: string): ScheduledTaskDto {
  const hook = db.select().from(automationWebhooks).where(eq(automationWebhooks.taskId, row.id)).get()
  return {
    id: row.id,
    projectId: row.projectId,
    userId: row.userId,
    name: row.name,
    agent: row.agent,
    config: readStoredConfig('schedule', row.config),
    prompt: row.prompt,
    cadence: readCadence(row.cadence),
    executionMode: row.executionMode,
    overlapPolicy: row.overlapPolicy,
    maxDurationMinutes: row.maxDurationMinutes,
    enabled: row.enabled,
    lastRunAt: row.lastRunAt,
    nextRunAt: row.nextRunAt,
    decisionsEnabled: row.decisionsEnabled,
    decisionMaxHours: row.decisionMaxHours,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    runs: listTaskRuns(db, row.id),
    runCount: db.select({ total: count() }).from(scheduledRuns).where(eq(scheduledRuns.taskId, row.id)).get()?.total ?? 0,
    webhook: hook ? webhookToDto(hook, publicUrl) : null,
    check: row.checkScript
      ? {
          script: row.checkScript,
          timeoutSeconds: row.checkTimeoutSeconds,
          approved: row.checkApprovedAt !== null,
          proposedBy: row.checkProposedBy,
        }
      : null,
  }
}

export interface ScheduledTaskInput {
  name: string
  agent: AgentKind
  /** Already resolved: replace `CLI_DEFAULT` before writing. */
  config: AgentConfig
  prompt: string
  cadence: ScheduleCadence
  overlapPolicy: ScheduleOverlapPolicy
  maxDurationMinutes: number
  enabled: boolean
  /** Null means no pre-turn check. */
  checkScript?: string | null
  checkTimeoutSeconds?: number
  /** Whether agents can request human decisions; disabled by default. */
  decisionsEnabled?: boolean
  decisionMaxHours?: number
}

function assertCoherent(agent: AgentKind, config: AgentConfig): void {
  if (config.agent !== agent) {
    throw badRequest('config_agent_mismatch', 'The configuration does not match the selected CLI.')
  }
}

/** Next run to arm, or an error explaining its absence. Active tasks without future runs would silently never execute, so reject them on write. */
function armedAt(cadence: ScheduleCadence, enabled: boolean, lastRunAt: number | null): number | null {
  // Webhooks have no schedule: calls trigger runs.
  if (!enabled || cadence.kind === 'webhook') return null
  const next = nextScheduleRun(cadence, Date.now(), lastRunAt)
  if (next === null) {
    throw badRequest('schedule_never_fires', 'This schedule has no upcoming run.')
  }
  return next
}

/**
 * Where a new task belongs: a project, or the creator's personal space. A personal task gets its
 * own directory here, under the account's personal directories, kept for all its runs.
 */
export type TaskOwner =
  | { projectId: string; userId: string; conversationId?: string }
  | { personal: { dataDir: string }; userId: string; conversationId?: string }

// Every change below is announced here: from the interface and from an agent's tools alike.

export function createScheduledTask(
  db: Db,
  events: ListEvents,
  owner: TaskOwner,
  input: ScheduledTaskInput,
): ScheduledTaskRow {
  assertCoherent(input.agent, input.config)
  const now = Date.now()
  // Checked before the directory exists: a rejected cadence must not leave an empty folder behind.
  const nextRunAt = armedAt(input.cadence, input.enabled, null)
  const workspaceId = 'personal' in owner
    ? createPersonalWorkspace(db, personalWorkspaceRoot(owner.personal.dataDir), owner.userId, input.name).id
    : null
  const row: ScheduledTaskRow = {
    id: randomUUID(),
    projectId: 'personal' in owner ? null : owner.projectId,
    workspaceId,
    userId: owner.userId,
    name: input.name,
    agent: input.agent,
    config: JSON.stringify(input.config),
    prompt: input.prompt,
    cadence: JSON.stringify(input.cadence),
    executionMode: 'fresh',
    overlapPolicy: input.overlapPolicy,
    maxDurationMinutes: input.maxDurationMinutes,
    enabled: input.enabled,
    createdByConversationId: owner.conversationId ?? null,
    checkScript: input.checkScript ?? null,
    checkTimeoutSeconds: input.checkTimeoutSeconds ?? DEFAULT_CHECK_TIMEOUT_SECONDS,
    // Interface-written scripts have been read by their author;
    // agent-written scripts await human review.
    checkApprovedAt: input.checkScript && !owner.conversationId ? now : null,
    checkProposedBy: input.checkScript && owner.conversationId ? owner.conversationId : null,
    decisionsEnabled: input.decisionsEnabled ?? false,
    decisionMaxHours: input.decisionMaxHours ?? DEFAULT_DECISION_HOURS,
    lastRunAt: null,
    nextRunAt,
    createdAt: now,
    updatedAt: now,
  }
  db.insert(scheduledTasks).values(row).run()
  events.listsChanged(scheduleChange(row))
  return row
}

/** Edits tasks. Null `agentConversationId` means interface edits, where saving counts as review. Agent-modified scripts become proposals again, like project action commands. */
export function updateScheduledTask(
  db: Db,
  events: ListEvents,
  current: ScheduledTaskRow,
  patch: Partial<ScheduledTaskInput>,
  agentConversationId: string | null = null,
): ScheduledTaskRow {
  const agent = patch.agent ?? current.agent
  const config = patch.config ?? parseAgentConfig(current.config)
  assertCoherent(agent, config)

  const cadence = patch.cadence ?? readCadence(current.cadence)
  const enabled = patch.enabled ?? current.enabled
  // Rearm only when cadence or pause changes: renaming must not postpone
  // an approaching interval run.
  const rearm = patch.cadence !== undefined || enabled !== current.enabled
  const next: ScheduledTaskRow = {
    ...current,
    name: patch.name ?? current.name,
    agent,
    config: JSON.stringify(config),
    prompt: patch.prompt ?? current.prompt,
    cadence: JSON.stringify(cadence),
    overlapPolicy: patch.overlapPolicy ?? current.overlapPolicy,
    maxDurationMinutes: patch.maxDurationMinutes ?? current.maxDurationMinutes,
    enabled,
    nextRunAt: rearm ? armedAt(cadence, enabled, current.lastRunAt) : current.nextRunAt,
    checkTimeoutSeconds: patch.checkTimeoutSeconds ?? current.checkTimeoutSeconds,
    decisionsEnabled: patch.decisionsEnabled ?? current.decisionsEnabled,
    decisionMaxHours: patch.decisionMaxHours ?? current.decisionMaxHours,
    updatedAt: Date.now(),
  }
  if (patch.checkScript !== undefined && patch.checkScript !== current.checkScript) {
    next.checkScript = patch.checkScript
    next.checkApprovedAt = patch.checkScript && !agentConversationId ? next.updatedAt : null
    next.checkProposedBy = patch.checkScript && agentConversationId ? agentConversationId : null
  }
  db.update(scheduledTasks).set(next).where(eq(scheduledTasks.id, current.id)).run()
  events.listsChanged(scheduleChange(next))
  return next
}

/** Approves exactly the reviewed script. If changed since display, approve nothing: otherwise unseen content would be approved. */
export function approveScheduleCheck(db: Db, events: ListEvents, task: ScheduledTaskRow, reviewed: string): ScheduledTaskRow {
  if (!task.checkScript) throw notFound('schedule_check_missing', 'This task has no check script.')
  if (task.checkScript !== reviewed) {
    throw conflict('schedule_check_changed', 'The check script changed since it was displayed: review it again.')
  }
  const next = { ...task, checkApprovedAt: Date.now(), checkProposedBy: null }
  db.update(scheduledTasks)
    .set({ checkApprovedAt: next.checkApprovedAt, checkProposedBy: null })
    .where(and(eq(scheduledTasks.id, task.id), eq(scheduledTasks.checkScript, reviewed)))
    .run()
  events.listsChanged(scheduleChange(task))
  return next
}

/** Deletes tasks and archives their now-ordinary conversations. Otherwise hourly runs would flood the main list after leaving their scheduled section, defeating `schedule_id`. Returns still-active conversations for callers to stop because nothing will monitor them anymore. */
export function deleteScheduledTask(db: Db, events: ListEvents, taskId: string): string[] {
  // Read before the row goes: whom to tell depends on whose task it was.
  const task = db.select({ projectId: scheduledTasks.projectId, userId: scheduledTasks.userId }).from(scheduledTasks).where(eq(scheduledTasks.id, taskId)).get()
  const threads = db
    .select({ id: conversations.id, status: conversations.status, archivedAt: conversations.archivedAt })
    .from(conversations)
    .where(eq(conversations.scheduleId, taskId))
    .all()

  const now = Date.now()
  const fresh = threads.filter((thread) => thread.archivedAt === null).map((thread) => thread.id)
  if (fresh.length > 0) {
    db.update(conversations).set({ archivedAt: now }).where(inArray(conversations.id, fresh)).run()
  }
  db.update(conversations).set({ scheduleId: null }).where(eq(conversations.scheduleId, taskId)).run()
  // Runs cascade on deletion.
  db.delete(scheduledTasks).where(eq(scheduledTasks.id, taskId)).run()
  // A failure warning about a task that no longer exists has nothing left to act on. Open tabs
  // pick this up on their next refresh: deletion has no live channel to them here.
  resolveNotifications(db, { type: 'schedule', id: taskId })
  removeMutes(db, { type: 'schedule', id: taskId })
  // Its runs leave the task's section for the archive.
  events.listsChanged(task ? scheduleChange(task, ['schedules', 'conversations']) : { reach: 'shared', kinds: ['schedules', 'conversations'] })

  return threads
    .filter((thread) => thread.status === 'running' || thread.status === 'awaiting_input')
    .map((thread) => thread.id)
}

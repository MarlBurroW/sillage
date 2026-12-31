import { Cron } from 'croner'
import { and, asc, count, eq, isNotNull, isNull } from 'drizzle-orm'
import { automationWebhooks, scheduledTasks, type ProjectRow, type ScheduledTaskRow } from '@sillage/db'
import {
  AUTOMATION_TEMPLATES,
  DEFAULT_CHECK_TIMEOUT_SECONDS,
  DEFAULT_SCHEDULE_DURATION_MINUTES,
  MAX_CHECK_SCRIPT_CHARS,
  MAX_CHECK_TIMEOUT_SECONDS,
  MAX_SCHEDULE_DURATION_MINUTES,
  MAX_SCHEDULE_NAME_CHARS,
  MAX_SCHEDULE_PROMPT_CHARS,
  MIN_CHECK_TIMEOUT_SECONDS,
  MIN_SCHEDULE_DURATION_MINUTES,
  ALL_WEEK_DAYS,
  automationConditionsSchema,
  effectiveMinGapMinutes,
  effortOf,
  isAcpAgent,
  isTimeZone,
  newScheduleSeed,
  upcomingScheduleRuns,
  windowLengthMinutes,
  checkScriptSchema,
  checkTimeoutSchema,
  parseAgentConfig,
  scheduleCadenceSchema,
  withEffort,
  type ScheduleCadence,
  type ScheduleOverlapPolicy,
  type ScheduleWindowRule,
  type WebhookSettings,
  type WebhookVerification,
} from '@sillage/protocol'
import { createWebhook, readSettings, revealSecret, webhookUrl } from '../automations/webhooks.js'
import { isMcpGrant } from '../auth/api-tokens.js'
import type { AppContext } from '../context.js'
import { listReadable, readStoredConfig } from '../conversations/stored-config.js'
import type { AppEvents } from '../events/app-events.js'
import { DomainError } from '../errors.js'
import { assertTokenExecution } from '../http/v1/execution-policy.js'
import type { TaskScheduler } from '../scheduler/task-scheduler.js'
import { createScheduledTask, readCadence, taskDirectory, updateScheduledTask, type ScheduledTaskInput, type TaskOwner } from '../scheduler/tasks.js'
import { readUserSettings } from '../settings/user-settings.js'
import { describeAgent, describeEffort, describeModel, describePermissions, type LaunchConfigs } from './agent-requests-models.js'
import { describeZod, Refusal, type Requester } from './agent-requests-shared.js'

/** Unattended work agents set up: `schedule_task`, `list_schedules`, `update_schedule`, `run_schedule` and `create_automation`, with the caps that keep it from multiplying. */

/** Minimum agent-created schedule interval. Interfaces allow tighter intervals because humans choose them; misunderstood per-minute tasks could consume quotas before discovery. */
export const MIN_AGENT_SCHEDULE_MINUTES = 15

/** Per-project task cap beyond which agents cannot add more; an account's personal tasks share one such cap. */
export const MAX_AGENT_SCHEDULES_PER_PROJECT = 20

/** Who asks: a session, or an API token's principal. Only what the schedule tools read. */
type ScheduleRequester = Pick<Requester, 'id' | 'userId' | 'agent' | 'scheduleId' | 'apiToken'>

/**
 * Where the tools act: a project, or null for the requester's personal tasks, which a personal
 * discussion reaches without naming a project. Nobody else sees those, admins included.
 */
type TaskScope = ProjectRow | null

/** Where a person finds the tasks in this scope, for the replies. */
function placeOf(project: TaskScope): string {
  return project ? 'project Automations' : 'Automations, under Personal'
}

/** A task's scope condition: the project's tasks, or the requester's personal ones. */
function inScope(project: TaskScope, userId: string) {
  return project ? eq(scheduledTasks.projectId, project.id) : and(isNull(scheduledTasks.projectId), eq(scheduledTasks.userId, userId))
}

/** Whether this account may change the task: its creator, or the owner of its project. */
function canChange(task: ScheduledTaskRow, project: TaskScope, userId: string): boolean {
  return task.userId === userId || project?.ownerId === userId
}

export class ScheduleRequests {
  constructor(
    private readonly ctx: AppContext,
    private readonly events: AppEvents,
    private readonly configs: LaunchConfigs,
    /** Webhook signing-secret key; absent means `create_automation` is rejected. */
    private readonly encryptionKey?: Buffer,
    /** Fires runs; absent means `run_schedule` is rejected. */
    private readonly scheduler?: Pick<TaskScheduler, 'runNow'>,
  ) {}

  /** Where « 9:00 » is 9:00 for the person asking: the zone they chose, else the server's. */
  private homeTimeZone(requester: ScheduleRequester): string {
    return readUserSettings(this.ctx.db, requester.userId).timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  }

  /**
   * Tasks counted against the agents' cap. The cap bounds what agents add on their own, so a
   * session only counts tasks some session created (`createdByConversationId`): the user's own
   * tasks must not lock agents out. A sessionless caller (API token) cannot be told apart from the
   * UI in that column, so it keeps counting every task of the project.
   */
  private agentScheduleCount(requester: ScheduleRequester, project: TaskScope): number {
    const scope = inScope(project, requester.userId)
    const [row] = this.ctx.db
      .select({ total: count() })
      .from(scheduledTasks)
      .where(requester.id ? and(scope, isNotNull(scheduledTasks.createdByConversationId)) : scope)
      .all()
    return row?.total ?? 0
  }

  // --- schedule_task -------------------------------------------------------------

  /** Creates scheduled tasks like interface forms. Model/effort choices remain available but permissions retain project defaults, especially important for unattended runs. Responses repeat them so agents can inform users. */
  async scheduleTask(
    requester: ScheduleRequester,
    project: TaskScope,
    payload: Record<string, unknown>,
  ): Promise<string> {
    if (requester.scheduleId) {
      throw new Refusal(
        'Refused: this session is itself a scheduled run. Tasks creating more tasks would multiply unattended; create a card with create_card instead.',
      )
    }

    const name = readName(payload.name)
    const prompt = readPrompt(payload.prompt)

    const existing = this.agentScheduleCount(requester, project)
    if (existing >= MAX_AGENT_SCHEDULES_PER_PROJECT) {
      throw new Refusal(
        `Refused: agents already created ${MAX_AGENT_SCHEDULES_PER_PROJECT} scheduled tasks and automations ${project ? 'in this project' : 'among the personal ones'}. The user can remove some in ${placeOf(project)}.`,
      )
    }

    const cadence = parseAgentCadence(payload, this.homeTimeZone(requester))
    const maxDurationMinutes = readDuration(payload.max_duration_minutes ?? DEFAULT_SCHEDULE_DURATION_MINUTES)
    const overlap = readOverlap(payload.overlap ?? 'skip')
    const checkScript = readCheckScript(payload.check_script ?? null)
    const checkTimeoutSeconds = readCheckTimeout(payload.check_timeout_seconds ?? DEFAULT_CHECK_TIMEOUT_SECONDS)

    const agent = this.configs.parseAgent(payload.agent, requester.agent, requester.apiToken)
    const config = await this.configs.launchConfig(agent, project, requester.userId, payload, requester.apiToken)
    const task = createScheduledTask(
      this.ctx.db,
      this.events,
      this.ownerOf(requester, project),
      {
        name,
        agent,
        config,
        prompt,
        cadence,
        overlapPolicy: overlap,
        maxDurationMinutes,
        enabled: true,
        checkScript,
        checkTimeoutSeconds,
      },
    )

    const lines = [
      `Scheduled task “${task.name}” created, id ${task.id}.`,
      ...describeTiming(cadence, task.nextRunAt),
      `Each run opens a new session: CLI ${describeAgent(this.ctx.db, agent)}, model ${describeModel(config)}, effort ${describeEffort(config)}, maximum ${task.maxDurationMinutes} min, ${project ? 'at the project root' : `in the task's own directory, shared by its runs: ${this.directoryOf(task)}`}.`,
      project ? null : 'It is a personal task: only this account sees it, and it belongs to no project.',
      describePermissions(config)
        ? `Warning: with ${project ? 'project' : 'account'} default permissions, runs may stop for approval nobody will provide, until their maximum duration. Tell the user to adjust task permissions in ${placeOf(project)}.`
        : null,
      task.checkScript
        ? `The check script awaits user approval: until approved, runs are skipped without running the script or opening a session. Tell the user they can review, test and approve it below this tool call or in ${placeOf(project)}.`
        : null,
      `The user can edit, pause, run or delete it in ${placeOf(project)}; update_schedule changes it. Runs appear under the task rather than in the session list.`,
    ]
    return lines.filter(Boolean).join('\n')
  }

  // --- list_schedules / update_schedule ------------------------------------------

  /** The project's tasks and automations, or the account's personal ones, as the Automations page lists them, with which ones this account may change. */
  listSchedules(requester: ScheduleRequester, project: TaskScope): string {
    const rows = this.ctx.db
      .select()
      .from(scheduledTasks)
      .where(inScope(project, requester.userId))
      .orderBy(asc(scheduledTasks.createdAt))
      .all()
    const scope = project ? `in project “${project.name}”` : 'among your personal ones (outside any project)'
    if (rows.length === 0) {
      return `No scheduled task or automation ${scope}. schedule_task creates one when the user asks for recurring work.`
    }
    const date = (ts: number | null) => (ts ? new Date(ts).toISOString() : 'never')
    let unreadable = 0
    const entries = listReadable(rows, (row) => {
      const cadence = readCadence(row.cadence)
      const config = readStoredConfig('schedule', row.config)
      const state = row.enabled ? 'active' : cadence.kind === 'once' && row.lastRunAt ? 'done' : 'paused'
      const writable = canChange(row, project, requester.userId)
      const prompt = row.prompt.replace(/\s+/g, ' ')
      return [
        `- “${row.name}”, id ${row.id}: ${state}${writable ? '' : ', read-only for you (only its creator or the project owner changes it)'}.`,
        `  When: ${describeCadence(cadence)}.${cadence.kind === 'webhook' ? '' : ` Next run: ${row.nextRunAt ? date(row.nextRunAt) : 'none'}.`} Last run: ${date(row.lastRunAt)}.`,
        `  Runs: CLI ${describeAgent(this.ctx.db, row.agent)}, model ${describeModel(config)}, effort ${describeEffort(config)}, at most ${row.maxDurationMinutes} min, ${row.overlapPolicy === 'wait' ? 'waits for' : 'skips while'} a previous run${row.checkScript ? `, check script ${row.checkApprovedAt ? 'approved' : 'awaiting approval'}` : ''}.`,
        `  Prompt: ${prompt.length > 300 ? `${prompt.slice(0, 300)}…` : prompt}`,
      ].join('\n')
    }, (count) => { unreadable = count })
    return [
      `${entries.length} task(s) ${scope}:`,
      ...entries,
      unreadable > 0 ? `${unreadable} more, saved by a newer version of Sillage, cannot be read, changed or run by this one.` : null,
      `update_schedule changes a task; the user also manages them in ${placeOf(project)}.`,
    ].filter(Boolean).join('\n')
  }

  /**
   * Edits a task as the form does, with the creation rules: the same cadence parameters and
   * floor, model and effort only (permissions stay as the task has them), and a check script an
   * agent writes waits for approval again.
   *
   * A scheduled run may change its own task's cadence and nothing else, so a watch can pace
   * itself: sooner when something is moving, later when nothing is. Its prompt, model, script and
   * other tasks stay out of reach, since nobody watches what a run decides.
   */
  async updateSchedule(requester: ScheduleRequester, project: TaskScope, payload: Record<string, unknown>): Promise<string> {
    const given = (key: string) => payload[key] !== undefined && payload[key] !== null
    const run = requester.scheduleId
    const task = run && !(typeof payload.task === 'string' && payload.task.trim()) ? this.ownTask(project, run) : this.findTask(requester, project, payload.task)
    if (run) {
      if (task.id !== run) {
        throw new Refusal(`Refused: a scheduled run can change only its own task's cadence, and “${task.name}” is another task. Tell the user what to change, or create a card with create_card.`)
      }
      const others = SELF_FORBIDDEN_FIELDS.filter((key) => given(key))
      if (others.length > 0) {
        throw new Refusal(`Refused: a scheduled run can change only its own task's cadence, not ${others.map((key) => `\`${key}\``).join(', ')}. Tell the user what else you would change.`)
      }
      if (given('at')) {
        throw new Refusal('Refused: a single date would end the task after that run. To set the delay before the next run, pass `every_minutes`: it counts from the start of this run.')
      }
    }
    if (!canChange(task, project, requester.userId)) {
      throw new Refusal(`Refused: only the creator of “${task.name}” or the project owner can change it. Tell the user what you would change.`)
    }
    const currentConfig = readStoredConfig('schedule', task.config)
    const current = readCadence(task.cadence)
    const webhook = current.kind === 'webhook'
    const patch: Partial<ScheduledTaskInput> = {}
    const changed: string[] = []

    if (given('name')) {
      patch.name = readName(payload.name)
      changed.push('name')
    }
    if (given('prompt')) {
      patch.prompt = readPrompt(payload.prompt)
      changed.push('prompt')
    }

    const cadenceKeys = ['every_minutes', 'cron', 'at', 'windows'].filter((key) => given(key) && payload[key] !== '')
    if (cadenceKeys.length > 0 || given('timezone') || payload.redraw === true) {
      if (webhook) {
        throw new Refusal(`“${task.name}” is a webhook automation: calls start it, so it has no cadence. The user edits its conditions in ${placeOf(project)}.`)
      }
      if (cadenceKeys.length > 0) {
        // New windows keep the zone they were read in, unless another is given.
        const timezone = given('timezone') ? payload.timezone : current.kind === 'windows' ? current.timeZone : undefined
        patch.cadence = parseAgentCadence({ ...payload, timezone }, this.homeTimeZone(requester))
      } else if (current.kind === 'windows') {
        let next = current
        if (given('timezone')) {
          if (typeof payload.timezone !== 'string' || !isTimeZone(payload.timezone)) {
            throw new Refusal(`Unknown \`timezone\` “${String(payload.timezone)}”: use an IANA name such as Europe/Paris.`)
          }
          next = { ...next, timeZone: payload.timezone }
        }
        if (payload.redraw === true) next = { ...next, seed: newScheduleSeed() }
        patch.cadence = next
      } else {
        throw new Refusal('`timezone` and `redraw` apply to a `windows` cadence; this task has another. Give a new cadence instead.')
      }
      changed.push('cadence')
    }

    if (given('agent') || given('model') || given('effort')) {
      const agent = this.configs.parseAgent(payload.agent, task.agent, requester.apiToken)
      const resolved = await this.configs.launchConfig(agent, project, requester.userId, { model: payload.model, effort: payload.effort }, requester.apiToken)
      if (agent === task.agent) {
        // Only what was asked moves: the task's permissions and other settings stay.
        let next = currentConfig
        if (given('model')) next = { ...next, model: resolved.model }
        if (given('effort')) next = withEffort(next, effortOf(resolved))
        patch.config = next
      } else {
        patch.agent = agent
        patch.config = resolved
      }
      changed.push(agent === task.agent ? 'model or effort' : 'CLI')
    }
    // Changing only the prompt or cadence can still give work to a CLI outside the OAuth consent.
    const runs = patch.config ?? currentConfig
    if (requester.apiToken && (isAcpAgent(runs.agent) || isMcpGrant(requester.apiToken))) assertTokenExecution(requester.apiToken, runs)

    if (given('max_duration_minutes')) {
      patch.maxDurationMinutes = readDuration(payload.max_duration_minutes)
      changed.push('maximum duration')
    }
    if (given('overlap')) {
      patch.overlapPolicy = readOverlap(payload.overlap)
      changed.push('overlap')
    }
    if (payload.check_script !== undefined || given('check_timeout_seconds')) {
      if (webhook) throw new Refusal(`“${task.name}” is a webhook automation: its script lives on its page in ${placeOf(project)}.`)
      if (payload.check_script !== undefined) patch.checkScript = readCheckScript(payload.check_script)
      if (given('check_timeout_seconds')) patch.checkTimeoutSeconds = readCheckTimeout(payload.check_timeout_seconds)
      changed.push('check script')
    }
    if (given('enabled')) {
      if (typeof payload.enabled !== 'boolean') throw new Refusal('`enabled` is true (resume) or false (pause).')
      patch.enabled = payload.enabled
      changed.push(payload.enabled ? 'resumed' : 'paused')
    }
    if (changed.length === 0) {
      throw new Refusal('Nothing to change: give at least one of `name`, `prompt`, a cadence (`every_minutes`, `cron`, `at`, `windows`, `timezone`, `redraw`), `agent`, `model`, `effort`, `max_duration_minutes`, `overlap`, `check_script`, `check_timeout_seconds` or `enabled`.')
    }

    const next = updateScheduledTask(this.ctx.db, this.events, task, patch, requester.id || null)
    // As in the form: resuming resets a webhook's tripped circuit breaker.
    if (patch.enabled) this.ctx.db.update(automationWebhooks).set({ trippedAt: null }).where(eq(automationWebhooks.taskId, task.id)).run()
    const cadence = readCadence(next.cadence)
    const config = parseAgentConfig(next.config)
    return [
      `Scheduled task “${next.name}” updated, id ${next.id}: ${changed.join(', ')}.`,
      run ? 'This run changed the cadence of its own task; the user sees this call in the run\'s session.' : null,
      ...(cadence.kind === 'webhook' ? [`Trigger: ${describeCadence(cadence)}.`] : describeTiming(cadence, next.nextRunAt)),
      next.enabled ? null : 'It is paused: no scheduled run until it is resumed (`enabled: true`).',
      `Each run: CLI ${describeAgent(this.ctx.db, next.agent)}, model ${describeModel(config)}, effort ${describeEffort(config)}, maximum ${next.maxDurationMinutes} min.`,
      patch.agent && describePermissions(config)
        ? `Warning: the new CLI takes the ${project ? 'project' : 'account'} default permissions, so runs may stop for approval nobody will provide. Tell the user to adjust them in ${placeOf(project)}.`
        : null,
      patch.checkScript && !next.checkApprovedAt
        ? `The new check script awaits user approval: until approved, runs are skipped. Tell the user they can review it below this tool call or in ${placeOf(project)}.`
        : null,
    ].filter(Boolean).join('\n')
  }

  /**
   * “Run now” for an agent, so it can offer the user a test run after creating or changing a task
   * and start it once they agree. The button's rules apply: creator or project owner, one run at a
   * time, the schedule left as it is, a webhook automation started only by a received call. An
   * agent's check script awaiting review stays unrun: the agent may skip the check, never run it.
   * A scheduled run cannot start runs, or tasks would chain themselves with nobody watching.
   */
  async runSchedule(requester: ScheduleRequester, project: TaskScope, payload: Record<string, unknown>): Promise<string> {
    if (!this.scheduler) throw new Refusal('Running scheduled tasks is not available from here.')
    if (requester.scheduleId) {
      throw new Refusal('Refused: this session is itself a scheduled run. A run starting runs would chain tasks unattended; tell the user instead.')
    }
    const task = this.findTask(requester, project, payload.task)
    if (!canChange(task, project, requester.userId)) {
      throw new Refusal(`Refused: only the creator of “${task.name}” or the project owner can run it by hand. Tell the user they can click “Run now” on the task.`)
    }
    const config = readStoredConfig('schedule', task.config)
    if (readCadence(task.cadence).kind === 'webhook') {
      throw new Refusal(`“${task.name}” is a webhook automation: a received call starts it. The user can replay a call from its log in ${placeOf(project)}.`)
    }
    if (payload.skip_check !== undefined && typeof payload.skip_check !== 'boolean') {
      throw new Refusal('`skip_check` is true (run without the check script) or false.')
    }
    const skipCheck = payload.skip_check === true
    if (task.checkScript && !task.checkApprovedAt && !skipCheck) {
      throw new Refusal(`The check script of “${task.name}” awaits user approval, so a run would start nothing. Ask the user to approve it (below the call that proposed it, or in ${placeOf(project)}), or pass \`skip_check: true\` to test the prompt without the script.`)
    }
    // A key launches only what its policy allows, whoever set up the task.
    if (requester.apiToken) assertTokenExecution(requester.apiToken, config)

    let run
    try {
      run = await this.scheduler.runNow(task.id, { skipCheck })
    } catch (err) {
      if (err instanceof DomainError && err.code === 'schedule_already_running') {
        throw new Refusal(`A run of “${task.name}” is still in progress: wait for it to finish, then try again.`)
      }
      throw err
    }
    if (run.status === 'failed') throw new Refusal(`The run of “${task.name}” could not start: ${run.error ?? 'unknown error'}.`)
    if (run.status === 'checking') {
      return [
        `Run of “${task.name}” started, id ${run.id}: its check script runs first (at most ${task.checkTimeoutSeconds} s), and a session opens only if the script asks for one.`,
        `The outcome appears in the task's run history in ${placeOf(project)}; list_schedules shows the last run.`,
      ].join('\n')
    }
    return [
      `Run of “${task.name}” started, id ${run.id}, in session ${run.conversationId}${skipCheck && task.checkScript ? ', without its check script' : ''}.`,
      `It runs unattended with the task's own settings: CLI ${describeAgent(this.ctx.db, task.agent)}, model ${describeModel(config)}, effort ${describeEffort(config)}, at most ${task.maxDurationMinutes} min. The schedule is unchanged.`,
      `Give the user the link session:${run.conversationId}; notify_when_done on that session resumes you when it finishes, and read_conversation reads its result.`,
      describePermissions(config)
        ? 'Warning: with these permissions the run may stop for approval nobody will provide, until its maximum duration.'
        : null,
    ].filter(Boolean).join('\n')
  }

  /** The task a scheduled run belongs to, when it names none. */
  private ownTask(project: TaskScope, taskId: string): ScheduledTaskRow {
    const task = this.ctx.db.select().from(scheduledTasks).where(eq(scheduledTasks.id, taskId)).get()
    if (!task) throw new Refusal('The task this run belongs to no longer exists.')
    if (task.projectId !== (project?.id ?? null)) throw new Refusal('This run\'s task belongs to its own project, or to none: call update_schedule without `project`.')
    return task
  }

  /** A task of this scope by id, or by name when unambiguous; a miss lists what exists. */
  private findTask(requester: ScheduleRequester, project: TaskScope, reference: unknown): ScheduledTaskRow {
    const wanted = typeof reference === 'string' ? reference.trim() : ''
    if (!wanted) throw new Refusal('The `task` parameter is required: a task id or name, from list_schedules. Only a scheduled run may omit it, for its own task.')
    const rows = this.ctx.db.select().from(scheduledTasks).where(inScope(project, requester.userId)).all()
    const byId = rows.find((row) => row.id === wanted)
    if (byId) return byId
    const byName = rows.filter((row) => row.name.toLocaleLowerCase() === wanted.toLocaleLowerCase())
    if (byName.length === 1) return byName[0]!
    if (byName.length > 1) {
      throw new Refusal(`Several tasks are named “${wanted}”: pass the id instead (${byName.map((row) => row.id).join(', ')}).`)
    }
    const known = rows.slice(0, 20).map((row) => `“${row.name}” (${row.id})`).join(', ')
    throw new Refusal(`No task “${wanted}” ${project ? `in project “${project.name}”` : 'among your personal tasks'}.${known ? ` ${project ? 'Its' : 'Your personal'} tasks: ${known}.` : project ? ' It has none.' : ' You have none.'}`)
  }

  /** Where a new task goes: the project, or the requester's personal space with its own directory. */
  private ownerOf(requester: ScheduleRequester, project: TaskScope): TaskOwner {
    const conversationId = requester.id || undefined
    return project
      ? { projectId: project.id, userId: requester.userId, conversationId }
      : { personal: { dataDir: this.ctx.config.paths.data }, userId: requester.userId, conversationId }
  }

  private directoryOf(task: ScheduledTaskRow): string {
    try {
      return taskDirectory(this.ctx.db, task)
    } catch {
      return 'unavailable'
    }
  }

  // --- create_automation ---------------------------------------------------------

  /** Webhook automation with `schedule_task` limits: no creation by automation-born sessions and project caps. Return signing secrets because agents need them to configure caller webhooks (`gh api repos/…/hooks`). */
  async createAutomation(
    requester: ScheduleRequester,
    project: TaskScope,
    payload: Record<string, unknown>,
  ): Promise<string> {
    if (!this.encryptionKey) throw new Refusal('Automations are unavailable on this server.')
    if (requester.scheduleId) {
      throw new Refusal(
        'Refused: this session was started by an automation or scheduled task. Automations creating more automations would multiply unattended; create a card with create_card instead.',
      )
    }
    const name = typeof payload.name === 'string' ? payload.name.trim() : ''
    if (!name) throw new Refusal('The `name` parameter is required.')
    if (name.length > MAX_SCHEDULE_NAME_CHARS) throw new Refusal(`Name too long (maximum ${MAX_SCHEDULE_NAME_CHARS} characters).`)

    const template = payload.template === undefined || payload.template === null || payload.template === ''
      ? null
      : AUTOMATION_TEMPLATES.find((entry) => entry.id === payload.template)
    if (template === undefined) {
      throw new Refusal(`Unknown template “${String(payload.template)}”. Available values: ${AUTOMATION_TEMPLATES.map((entry) => entry.id).join(', ')}.`)
    }
    const prompt = typeof payload.prompt === 'string' && payload.prompt.trim() ? payload.prompt.trim() : (template?.prompt.en ?? '')
    if (!prompt) throw new Refusal('Without a template, `prompt` is required: instructions with `{{payload.…}}` placeholders.')
    if (prompt.length > MAX_SCHEDULE_PROMPT_CHARS) throw new Refusal(`Instructions too long (maximum ${MAX_SCHEDULE_PROMPT_CHARS} characters).`)

    const settings: Partial<WebhookSettings> = { ...template?.settings }
    if (payload.conditions !== undefined) {
      const parsed = automationConditionsSchema.safeParse({ mode: payload.match ?? 'all', rules: payload.conditions })
      if (!parsed.success) throw new Refusal(describeZod(parsed.error))
      settings.conditions = parsed.data
    }
    if (typeof payload.subject_path === 'string') settings.subjectPath = payload.subject_path.trim()
    if (payload.verification !== undefined) {
      const presets: Record<string, WebhookVerification> = {
        github: { kind: 'hmac', header: 'x-hub-signature-256', algorithm: 'sha256', prefix: 'sha256=' },
        gitlab: { kind: 'token', header: 'x-gitlab-token' },
        none: { kind: 'none' },
      }
      const chosen = presets[String(payload.verification)]
      if (!chosen) throw new Refusal('`verification` must be `github`, `gitlab` or `none`.')
      settings.verification = chosen
    }

    const existing = this.agentScheduleCount(requester, project)
    if (existing >= MAX_AGENT_SCHEDULES_PER_PROJECT) {
      throw new Refusal(`Refused: agents already created ${MAX_AGENT_SCHEDULES_PER_PROJECT} scheduled tasks and automations ${project ? 'in this project' : 'among the personal ones'}. The user can remove some in ${placeOf(project)}.`)
    }

    const agent = this.configs.parseAgent(payload.agent, requester.agent, requester.apiToken)
    const config = await this.configs.launchConfig(agent, project, requester.userId, payload, requester.apiToken)
    const key = this.encryptionKey
    const { task, hook } = this.ctx.db.transaction(() => {
      const task = createScheduledTask(
        this.ctx.db,
        this.events,
        this.ownerOf(requester, project),
        {
          name,
          agent,
          config,
          prompt,
          cadence: { kind: 'webhook' },
          overlapPolicy: 'wait',
          maxDurationMinutes: DEFAULT_SCHEDULE_DURATION_MINUTES,
          enabled: true,
        },
      )
      return { task, hook: createWebhook(this.ctx.db, key, task.id, settings, template?.id ?? null) }
    })
    const url = webhookUrl(this.ctx.config.server.publicUrl, hook.token)
    const verification = readSettings(hook).verification
    const secret = revealSecret(key, hook)

    return [
      `Automation “${task.name}” created (id ${task.id}), enabled.`,
      `Address: ${url}`,
      verification.kind === 'none'
        ? 'Verification: none; the URL alone is sufficient. Tell the user.'
        : `Signing secret: ${secret} (${verification.kind === 'hmac' ? `HMAC ${verification.algorithm} in header ${verification.header}` : `token in header ${verification.header}`}). Copy it only into the webhook configuration.`,
      'For GitHub: `gh api repos/OWNER/REPO/hooks -f name=web -F active=true -f "events[]=issues" -f config[url]=<url> -f config[content_type]=json -f config[secret]=<secret>` (adapt events to conditions).',
      `Each accepted call opens a new session (CLI ${describeAgent(this.ctx.db, agent)}, model ${describeModel(config)}), one at a time, maximum ${DEFAULT_SCHEDULE_DURATION_MINUTES} min; exceeding ${readSettings(hook).maxRunsPerHour} launches per hour pauses it.`,
      `The user adjusts conditions, script and prompt in ${placeOf(project)}, which also shows received calls and their outcomes.`,
      project ? null : `It is a personal automation: only this account sees it, and each session works in its own directory, shared by its runs: ${this.directoryOf(task)}.`,
    ].filter(Boolean).join('\n')
  }
}

/** What a scheduled run may not change in its own task: everything but the cadence. */
const SELF_FORBIDDEN_FIELDS = ['name', 'prompt', 'agent', 'model', 'effort', 'max_duration_minutes', 'overlap', 'check_script', 'check_timeout_seconds', 'enabled']

function readName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name) throw new Refusal('The `name` parameter is required: a short task name.')
  if (name.length > MAX_SCHEDULE_NAME_CHARS) throw new Refusal(`Name too long (maximum ${MAX_SCHEDULE_NAME_CHARS} characters).`)
  return name
}

function readPrompt(value: unknown): string {
  const prompt = typeof value === 'string' ? value.trim() : ''
  if (!prompt) throw new Refusal('The `prompt` parameter is required: instructions replayed at each run.')
  if (prompt.length > MAX_SCHEDULE_PROMPT_CHARS) {
    throw new Refusal(`Instructions too long (${prompt.length} characters, maximum ${MAX_SCHEDULE_PROMPT_CHARS}). Put details in a file and cite it.`)
  }
  return prompt
}

function readDuration(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_SCHEDULE_DURATION_MINUTES || value > MAX_SCHEDULE_DURATION_MINUTES) {
    throw new Refusal(`\`max_duration_minutes\` must be an integer between ${MIN_SCHEDULE_DURATION_MINUTES} and ${MAX_SCHEDULE_DURATION_MINUTES}.`)
  }
  return value
}

function readOverlap(value: unknown): ScheduleOverlapPolicy {
  if (value !== 'skip' && value !== 'wait') {
    throw new Refusal('`overlap` must be `skip` (skip this run) or `wait` (wait for the previous run to finish).')
  }
  return value
}

/** Empty or null removes the script, as clearing the form field does. */
function readCheckScript(value: unknown): string | null {
  const parsed = checkScriptSchema.safeParse(value)
  if (!parsed.success) throw new Refusal(`\`check_script\` is the script text, at most ${MAX_CHECK_SCRIPT_CHARS} characters.`)
  return parsed.data
}

function readCheckTimeout(value: unknown): number {
  const parsed = checkTimeoutSchema.safeParse(value)
  if (!parsed.success) {
    throw new Refusal(`\`check_timeout_seconds\` must be an integer between ${MIN_CHECK_TIMEOUT_SECONDS} and ${MAX_CHECK_TIMEOUT_SECONDS}.`)
  }
  return parsed.data
}

/** Cadence and next runs, as both tools report them; windows list a few more to show their variety. */
function describeTiming(cadence: ScheduleCadence, nextRunAt: number | null): string[] {
  return [
    `Cadence: ${describeCadence(cadence)}. Next run: ${nextRunAt ? new Date(nextRunAt).toISOString() : 'none'}.`,
    cadence.kind === 'windows' && nextRunAt
      ? `Following runs: ${upcomingScheduleRuns(cadence, nextRunAt, 4).map((run) => new Date(run).toISOString()).join(', ')}. update_schedule with \`redraw: true\` draws other times.`
      : '',
  ].filter(Boolean)
}

/** Agent cadence: exactly one of `every_minutes`, `cron`, `at`, `windows`. Flat parameters rather than discriminated objects match familiar `CronCreate` and reduce model mistakes. */
function parseAgentCadence(payload: Record<string, unknown>, homeTimeZone: string): ScheduleCadence {
  const given = ['every_minutes', 'cron', 'at', 'windows'].filter(
    (key) => payload[key] !== undefined && payload[key] !== null && payload[key] !== '',
  )
  if (given.length !== 1) {
    throw new Refusal(
      'Provide exactly one cadence: `every_minutes` (interval), `cron` (five-field pattern), `at` (single ISO 8601 date and time) or `windows` (runs placed in time windows).',
    )
  }
  if (given[0] === 'windows') return parseAgentWindows(payload.windows, payload.timezone || homeTimeZone)

  let candidate: unknown
  if (given[0] === 'every_minutes') {
    candidate = { kind: 'interval', minutes: payload.every_minutes }
  } else if (given[0] === 'cron') {
    candidate = { kind: 'cron', expression: typeof payload.cron === 'string' ? payload.cron.trim() : payload.cron }
  } else {
    const at = typeof payload.at === 'string' ? Date.parse(payload.at) : Number.NaN
    if (Number.isNaN(at)) throw new Refusal('`at` must be an ISO 8601 date, e.g. 2026-10-12T09:00:00+02:00.')
    if (at <= Date.now()) throw new Refusal('`at` is in the past.')
    candidate = { kind: 'once', at }
  }

  const parsed = scheduleCadenceSchema.safeParse(candidate)
  if (!parsed.success) {
    throw new Refusal(
      given[0] === 'cron'
        ? `Invalid cron pattern “${String(payload.cron)}”: use five fields (minute hour day month weekday), in server time.`
        : '`every_minutes` must be a positive integer.',
    )
  }

  const cadence = parsed.data
  if (cadence.kind === 'interval' && cadence.minutes < MIN_AGENT_SCHEDULE_MINUTES) {
    throw new Refusal(`Interval too short: minimum ${MIN_AGENT_SCHEDULE_MINUTES} minutes.`)
  }
  if (cadence.kind === 'cron') {
    const [first, second] = new Cron(cadence.expression, { paused: true }).nextRuns(2)
    if (first && second && second.getTime() - first.getTime() < MIN_AGENT_SCHEDULE_MINUTES * 60_000) {
      throw new Refusal(`Pattern too frequent: minimum ${MIN_AGENT_SCHEDULE_MINUTES} minutes between runs.`)
    }
  }
  return cadence
}

/**
 * `windows` as agents write it: snake_case, optional days and bounds, `24:00` accepted for the end
 * of the day, and `times` or `every_minutes` deciding the mode. Normalized into the protocol's
 * shape, with the same 15-minute floor as intervals: a random rule left to its automatic spacing
 * gets that floor instead, when it fits.
 */
function parseAgentWindows(raw: unknown, timeZone: unknown): ScheduleCadence {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Refusal('`windows` must be a non-empty array of windows such as `{ "from": "09:00", "to": "12:00", "times": 5 }`.')
  }
  if (typeof timeZone !== 'string' || !isTimeZone(timeZone)) {
    throw new Refusal(`Unknown \`timezone\` “${String(timeZone)}”: use an IANA name such as Europe/Paris.`)
  }

  const rules = raw.map((entry: unknown, index): ScheduleWindowRule => {
    const where = `\`windows[${index}]\``
    if (!entry || typeof entry !== 'object') throw new Refusal(`${where} must be an object.`)
    const window = entry as Record<string, unknown>
    const days = window.days === undefined ? [...ALL_WEEK_DAYS] : window.days
    if (!Array.isArray(days) || days.length === 0 || days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) {
      throw new Refusal(`${where}.days lists ISO weekdays, 1 (Monday) to 7 (Sunday).`)
    }
    const time = (value: unknown, fallback: string, name: string): string => {
      const text = value === undefined ? fallback : value
      if (typeof text !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(text)) {
        throw new Refusal(`${where}.${name} must be a time such as 09:00.`)
      }
      return text === '24:00' ? '00:00' : text
    }
    const base = {
      days: [...new Set(days as number[])].sort((a, b) => a - b),
      from: time(window.from, '00:00', 'from'),
      to: time(window.to, '24:00', 'to'),
    }
    const hasTimes = window.times !== undefined
    if (hasTimes === (window.every_minutes !== undefined)) {
      throw new Refusal(`${where} needs exactly one of \`times\` (runs drawn at random) and \`every_minutes\` (regular runs).`)
    }
    if (hasTimes) {
      const per = window.per ?? 'day'
      if (per !== 'day' && per !== 'week') throw new Refusal(`${where}.per is \`day\` or \`week\`.`)
      const rule: Extract<ScheduleWindowRule, { mode: 'random' }> = { ...base, mode: 'random', count: window.times as number, per, minGapMinutes: window.min_gap_minutes as number | undefined }
      if (rule.minGapMinutes === undefined && effectiveMinGapMinutes(rule) < MIN_AGENT_SCHEDULE_MINUTES) {
        rule.minGapMinutes = MIN_AGENT_SCHEDULE_MINUTES
      }
      return rule
    }
    return { ...base, mode: 'every', minutes: window.every_minutes as number, jitterMinutes: window.jitter_minutes as number | undefined }
  })

  const parsed = scheduleCadenceSchema.safeParse({ kind: 'windows', rules, timeZone, seed: newScheduleSeed() })
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const [field, index, ...rest] = issue.path
      return field === 'rules' && typeof index === 'number'
        ? `\`windows[${index}]${rest.length ? `.${rest.join('.')}` : ''}\`: ${issue.message}`
        : issue.message
    })
    throw new Refusal(`Invalid windows — ${issues.join('; ')}`)
  }
  for (const [index, rule] of rules.entries()) {
    const spacing = rule.mode === 'random' ? effectiveMinGapMinutes(rule) : rule.minutes - 2 * (rule.jitterMinutes ?? 0)
    if (spacing < MIN_AGENT_SCHEDULE_MINUTES) {
      throw new Refusal(
        `\`windows[${index}]\` is too frequent: runs must stay ${MIN_AGENT_SCHEDULE_MINUTES} minutes apart (${spacing} here).`,
      )
    }
  }
  // Rules add up: two of them can still land runs close together.
  const upcoming = upcomingScheduleRuns(parsed.data, Date.now(), 200)
  for (let i = 1; i < upcoming.length; i++) {
    if (upcoming[i]! - upcoming[i - 1]! < MIN_AGENT_SCHEDULE_MINUTES * 60_000) {
      throw new Refusal(`These windows overlap: two runs fall less than ${MIN_AGENT_SCHEDULE_MINUTES} minutes apart. Separate their hours.`)
    }
  }
  return parsed.data
}

function describeCadence(cadence: ScheduleCadence): string {
  if (cadence.kind === 'interval') return `every ${cadence.minutes} minutes`
  if (cadence.kind === 'cron') return `cron pattern \`${cadence.expression}\``
  if (cadence.kind === 'webhook') return 'on each webhook call'
  if (cadence.kind === 'windows') return `${cadence.rules.map(describeWindowRule).join('; plus ')} (${cadence.timeZone})`
  return `once, at ${new Date(cadence.at).toISOString()}`
}

function describeWindowRule(rule: ScheduleWindowRule): string {
  const window = windowLengthMinutes(rule) === 1440 && rule.from === '00:00' ? 'any time of day' : `between ${rule.from} and ${rule.to}`
  const days = rule.days.length === 7 ? 'every day' : `on ISO weekdays ${rule.days.join(',')}`
  if (rule.mode === 'every') {
    return `every ${rule.minutes} minutes${rule.jitterMinutes ? ` ±${rule.jitterMinutes}` : ''} ${window}, ${days}`
  }
  return `${rule.count} random runs per ${rule.per} ${window}, ${days}, at least ${effectiveMinGapMinutes(rule)} minutes apart`
}

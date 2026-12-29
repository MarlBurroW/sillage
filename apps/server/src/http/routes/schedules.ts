import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, asc, desc, eq, isNotNull, isNull, or } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { publicUrlOf } from '../../settings/app-settings.js'
import { automationWebhooks, projects, scheduledRuns, scheduledTasks, type ProjectRow, type ScheduledTaskRow } from '@sillage/db'
import {
  AUTOMATION_TEMPLATES,
  UNREADABLE_HEADER,
  approveScheduleCheckBodySchema,
  createScheduledTaskBodySchema,
  runScheduleBodySchema,
  testScheduleCheckBodySchema,
  updateScheduledTaskBodySchema,
  type ScheduleCheckResultDto,
  type ScheduledRunDto,
  type ScheduledTaskDto,
} from '@sillage/protocol'
import { createWebhook } from '../../automations/webhooks.js'
import { listReadable } from '../../conversations/stored-config.js'
import { checkStateDir } from '../../scheduler/check.js'
import {
  approveScheduleCheck,
  createScheduledTask,
  deleteScheduledTask,
  listTaskRuns,
  readableTask,
  readCadence,
  runToDto,
  taskDirectory,
  type TaskOwner,
  taskToDto,
  updateScheduledTask,
  writableTask,
} from '../../scheduler/tasks.js'
import { readableProjectsFilter, requireReadableProject } from '../../projects/access.js'
import type { Services } from '../../composition.js'
import type { AppContext } from '../context.js'
import { badRequest, notFound } from '../errors.js'
import { requireUser } from '../require-user.js'

/** Scheduled tasks. Project viewers may read a project's tasks, like conversations. Only their creator or project owner may edit: runs use the creator's identity and selected permissions, which another account must not expand on their behalf. A personal task, outside every project, is its creator's alone. */
export function registerScheduleRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  { sessions, events, registry, tasks, automations }: Pick<Services, 'sessions' | 'events' | 'registry' | 'tasks' | 'automations'>,
): void {
  // Read on every call: configuration may be missing at registration time.
  const publicUrl = () => publicUrlOf(ctx.db, ctx.config)
  const loadProject = (projectId: string, userId: string) => requireReadableProject(ctx.db, projectId, userId, { archived: 'include' })
  const loadWritable = (taskId: string, userId: string): ScheduledTaskRow => writableTask(ctx.db, taskId, userId)

  const one = (row: ScheduledTaskRow): ScheduledTaskDto => taskToDto(ctx.db, row, publicUrl())

  /** All visible tasks across projects, and this account's personal ones; the Automations space groups them. */
  app.get('/api/schedules', async (request, reply): Promise<ScheduledTaskDto[]> => {
    const user = requireUser(request)
    const rows = ctx.db
      .select({ task: scheduledTasks })
      .from(scheduledTasks)
      .leftJoin(projects, eq(projects.id, scheduledTasks.projectId))
      .where(or(
        and(isNotNull(scheduledTasks.projectId), readableProjectsFilter(user.id, { includeArchived: true })),
        // Personal tasks are their creator's alone, admins included.
        and(isNull(scheduledTasks.projectId), eq(scheduledTasks.userId, user.id)),
      ))
      .orderBy(asc(scheduledTasks.createdAt))
      .all()
    return listReadable(rows, (row) => one(row.task), (count) => reply.header(UNREADABLE_HEADER, count))
  })

  const create = async (owner: TaskOwner, raw: unknown): Promise<ScheduledTaskDto> => {
    const body = createScheduledTaskBodySchema.parse(raw)
    // As with conversation creation, retain explicit settings rather than a 'CLI default'
    // whose meaning could change between runs.
    const config = await registry.adapter(body.agent).resolveDefaults(body.config)
    // Decisions live in a project's Activity: a personal task has none to ask in.
    const input = 'personal' in owner ? { ...body, config, decisionsEnabled: false } : { ...body, config }
    // Create the task and webhook together: automation without an address would never
    // receive anything and would remain silently broken.
    const row = ctx.db.transaction(() => {
      const created = createScheduledTask(ctx.db, events, owner, input)
      if (body.cadence.kind === 'webhook') {
        const template = AUTOMATION_TEMPLATES.find((entry) => entry.id === body.webhook?.template)
        createWebhook(ctx.db, automations.key, created.id, { ...template?.settings, ...body.webhook?.settings }, template?.id ?? null)
      }
      return created
    })
    return one(row)
  }

  app.post('/api/projects/:id/schedules', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadProject(id, user.id)
    return reply.status(201).send(await create({ projectId: id, userId: user.id }, request.body))
  })

  /** A personal task, outside every project: only its creator sees it, and it runs in its own directory. */
  app.post('/api/schedules', async (request, reply) => {
    const user = requireUser(request)
    return reply.status(201).send(await create({ personal: { dataDir: ctx.config.paths.data }, userId: user.id }, request.body))
  })

  app.patch('/api/schedules/:id', async (request): Promise<ScheduledTaskDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = updateScheduledTaskBodySchema.parse(request.body)
    const task = loadWritable(id, user.id)
    // Schedules and webhooks cannot be swapped: one has a time, the other an address
    // and journal. Create another instead of losing either along the way.
    if (body.cadence && (body.cadence.kind === 'webhook') !== (readCadence(task.cadence).kind === 'webhook')) {
      throw badRequest('automation_trigger_fixed', 'A scheduled task cannot become a webhook automation, or the reverse.')
    }
    // Re-enabling after the circuit breaker trips resets it.
    if (body.enabled) {
      ctx.db.update(automationWebhooks).set({ trippedAt: null }).where(eq(automationWebhooks.taskId, task.id)).run()
    }

    const config = body.config
      ? await registry.adapter(body.agent ?? task.agent).resolveDefaults(body.config)
      : undefined
    const patch = task.projectId ? { ...body, config } : { ...body, config, decisionsEnabled: undefined }
    return one(updateScheduledTask(ctx.db, events, task, patch))
  })

  app.delete('/api/schedules/:id', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadWritable(id, user.id)

    const running = deleteScheduledTask(ctx.db, events, id)
    // An in-flight run loses its bounds when its task disappears, so stop it too.
    await Promise.all(running.map((conversationId) => sessions.terminate(conversationId)))
    // State retained by its check between runs is no longer needed.
    await rm(checkStateDir(ctx.config.paths.data, id), { recursive: true, force: true })
    return reply.status(204).send()
  })

  /** The runs before the ones a task comes with, a page at a time. */
  app.get('/api/schedules/:id/runs', async (request): Promise<ScheduledRunDto[]> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { before } = z.object({ before: z.coerce.number().int().positive().optional() }).parse(request.query)
    return listTaskRuns(ctx.db, readableTask(ctx.db, id, user.id).task.id, before)
  })

  /** 'Run now': an out-of-cycle run that leaves the next scheduled run unchanged. */
  app.post('/api/schedules/:id/run', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadWritable(id, user.id)
    const body = runScheduleBodySchema.parse(request.body ?? {})
    return reply.status(201).send(runToDto(await tasks.runNow(id, { skipCheck: body.skipCheck })))
  })

  /** Runs a form's check script, saved or unsaved, without launching anything. This executes server code and requires permission to edit the task or create one in its scope. State retained between runs remains untouched. */
  const testCheck = async (raw: unknown, userId: string, project: ProjectRow | null): Promise<ScheduleCheckResultDto> => {
    const body = testScheduleCheckBodySchema.parse(raw)
    const task = body.taskId ? loadWritable(body.taskId, userId) : null
    if (task && task.projectId !== (project?.id ?? null)) throw notFound('schedule_not_found', 'Scheduled task not found.')
    const previous = task
      ? ctx.db
          .select({ startedAt: scheduledRuns.startedAt, status: scheduledRuns.status })
          .from(scheduledRuns)
          .where(and(eq(scheduledRuns.taskId, task.id), isNotNull(scheduledRuns.conversationId)))
          .orderBy(desc(scheduledRuns.startedAt))
          .get()
      : undefined
    // A personal draft has no directory yet: an empty one stands in, removed after the trial.
    const scratch = !project && !task ? await mkdtemp(join(tmpdir(), 'sillage-check-cwd-')) : null
    try {
      return await tasks.testCheck(body.script, {
        taskId: task?.id ?? '',
        taskName: task?.name ?? '',
        projectId: project?.id ?? '',
        cwd: project ? project.workspacePath : task ? taskDirectory(ctx.db, task) : scratch!,
        // Without a task, use an empty directory: the trial copies it without writing to it.
        stateDir: checkStateDir(ctx.config.paths.data, task?.id ?? '_draft'),
        firedAt: Date.now(),
        trigger: 'test',
        previous: previous ?? null,
        timeoutMs: body.timeoutSeconds * 1000,
      })
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true })
    }
  }

  app.post('/api/projects/:id/schedules/check-test', async (request): Promise<ScheduleCheckResultDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    return testCheck(request.body, user.id, loadProject(id, user.id))
  })

  app.post('/api/schedules/check-test', async (request): Promise<ScheduleCheckResultDto> => {
    const user = requireUser(request)
    return testCheck(request.body, user.id, null)
  })

  /** Approves the exact agent-proposed script that was reviewed. */
  app.post('/api/schedules/:id/check/approve', async (request): Promise<ScheduledTaskDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = approveScheduleCheckBodySchema.parse(request.body)
    return one(approveScheduleCheck(ctx.db, events, loadWritable(id, user.id), body.script))
  })
}

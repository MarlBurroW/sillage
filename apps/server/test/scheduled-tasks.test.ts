import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { asc, eq } from 'drizzle-orm'
import {
  acpAgents,
  conversations,
  openDatabase,
  personalWorkspaces,
  projects,
  runMigrations,
  scheduledRuns,
  scheduledTasks,
  users,
} from '@sillage/db'
import {
  CHECK_SKIP_EXIT_CODE,
  DEFAULT_CLAUDE_CONFIG,
  DEFAULT_CODEX_CONFIG,
  defaultConfigFor,
  nextScheduleRun,
  type AgentConfig,
  type ScheduleCadence,
  type ScheduleOverlapPolicy,
} from '@sillage/protocol'
import { AcpAgents } from '../src/acp-agents/service.js'
import { AgentRegistry } from '../src/agents/registry.js'
import type { Config } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import { SecretStore } from '../src/secrets/store.js'
import { TaskScheduler, buildRunPrompt } from '../src/scheduler/task-scheduler.js'
import { runCheck, runScript, signalCheckTree, verdictOf } from '../src/scheduler/check.js'
import { parseCheckNotice } from '../src/scheduler/check-notice.js'
import { approveScheduleCheck, createScheduledTask, deleteScheduledTask, listTaskRuns, taskToDto, updateScheduledTask } from '../src/scheduler/tasks.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { LaunchConfigs } from '../src/sessions/agent-requests-models.js'
import { ScheduleRequests } from '../src/sessions/agent-requests-schedules.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { Notifications, OutgoingNotification } from '../src/notifications/dispatcher.js'
import { writeDateFormat } from '../src/settings/user-settings.js'
import { AppEvents } from '../src/events/app-events.js'
import { goneWithin, killAfter, running, writtenPids } from './process-support.js'

const MINUTE = 60_000

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-scheduled-tasks-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()

  const sent: { to: string; text: string }[] = []
  const terminated: string[] = []
  let failSend = false
  const sessions = {
    async sendMessage(to: string, _id: string, text: string) {
      if (failSend) throw new Error('CLI introuvable')
      sent.push({ to, text })
      // The real manager sets conversations `running` when CLIs begin turns.
      db.update(conversations).set({ status: 'running' }).where(eq(conversations.id, to)).run()
    },
    async terminate(id: string) {
      terminated.push(id)
      db.update(conversations).set({ status: 'interrupted' }).where(eq(conversations.id, id)).run()
    },
  } as unknown as SessionManager
  const registry = {
    adapter: () => ({
      models: async () => ({ models: [] }),
      resolveDefaults: async (config: AgentConfig) => (config.model ? config : { ...config, model: 'default' }),
    }),
  } as unknown as AgentRegistry
  const config = {
    paths: { worktrees: join(dir, 'worktrees'), data: join(dir, 'data') },
    server: { publicUrl: 'https://sillage.example/' },
  } as unknown as Config
  const log = new EventLog(db)
  const notified: { userId: string; notification: OutgoingNotification }[] = []
  const resolved: unknown[] = []
  const notifications = { dispatch: async (userId: string, notification: OutgoingNotification) => { notified.push({ userId, notification }) }, resolve: (source: unknown) => { resolved.push(source) } } as unknown as Notifications
  const scheduler = new TaskScheduler({ db, config }, sessions, new AppEvents(), registry, log, notifications)

  const task = (cadence: ScheduleCadence, overlapPolicy: ScheduleOverlapPolicy = 'skip', maxDurationMinutes = 30) =>
    createScheduledTask(
      db,
      new AppEvents(),
      { projectId: 'project', userId: 'owner' },
      { name: 'Veille', agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, prompt: 'Sonde les CLI.', cadence, overlapPolicy, maxDurationMinutes, enabled: true },
    )

  /** Completes turns like CLIs: response followed by idle. */
  const finish = (conversationId: string, reply: string) => {
    log.append(conversationId, {
      type: 'message.completed',
      messageId: `m-${reply}`,
      role: 'assistant',
      blocks: [{ type: 'text', text: reply }],
      parentToolCallId: null,
    })
    log.append(conversationId, {
      type: 'turn.completed',
      stopReason: 'end_turn',
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    })
    db.update(conversations).set({ status: 'idle' }).where(eq(conversations.id, conversationId)).run()
  }

  /** Task with a check written through the interface (approved) or by an agent. */
  const checkedTask = (checkScript: string, options: { byAgent?: boolean; prompt?: string; timeoutSeconds?: number } = {}) =>
    createScheduledTask(
      db,
      new AppEvents(),
      { projectId: 'project', userId: 'owner', conversationId: options.byAgent ? 'agent-conversation' : undefined },
      {
        name: 'Veille',
        agent: 'claude',
        config: DEFAULT_CLAUDE_CONFIG,
        prompt: options.prompt ?? 'Sonde les CLI.',
        cadence: { kind: 'interval', minutes: 60 },
        overlapPolicy: 'skip',
        maxDurationMinutes: 30,
        enabled: true,
        checkScript,
        checkTimeoutSeconds: options.timeoutSeconds ?? 30,
      },
    )

  /** Checks do not block sweeps: wait for their run verdicts. */
  const settled = async (taskId: string) => {
    for (let i = 0; i < 300; i++) {
      const open = db.select().from(scheduledRuns).where(eq(scheduledRuns.taskId, taskId)).all()
      if (open.length > 0 && open.every((run) => run.status !== 'checking')) return open
      await new Promise((done) => setTimeout(done, 50))
    }
    throw new Error('La vérification ne s’est pas terminée')
  }

  const runs = () => db.select().from(scheduledRuns).orderBy(asc(scheduledRuns.startedAt), asc(scheduledRuns.scheduledFor)).all()
  const reload = (id: string) => db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()!

  return {
    db, dir, dbPath, log, sessions, registry, config, notifications, scheduler, task, checkedTask, settled, finish, runs, reload, sent, terminated, notified, resolved,
    failNextSends: () => { failSend = true },
    restoreSends: () => { failSend = false },
  }
}

test('nextScheduleRun counts an interval from the last run and never catches up', () => {
  const every10: ScheduleCadence = { kind: 'interval', minutes: 10 }
  assert.equal(nextScheduleRun(every10, 1000), 1000 + 10 * MINUTE)
  assert.equal(nextScheduleRun(every10, 5 * MINUTE, MINUTE), 11 * MINUTE)
  // Daemon missed three intervals: one upcoming run rather than three.
  assert.equal(nextScheduleRun(every10, 40 * MINUTE, MINUTE), 50 * MINUTE)

  assert.equal(nextScheduleRun({ kind: 'once', at: 500 }, 100), 500)
  assert.equal(nextScheduleRun({ kind: 'once', at: 500 }, 500), null)

  const monday = nextScheduleRun({ kind: 'cron', expression: '0 9 * * 1' }, Date.now())!
  assert.equal(new Date(monday).getDay(), 1)
  assert.equal(new Date(monday).getHours(), 9)
})

test('buildRunPrompt tells the agent it runs alone and hands over the previous run', () => {
  const task = { name: 'Veille', prompt: 'Compare à {{previous_run_summary}} ({{previous_run_date}}).', projectId: 'p', maxDurationMinutes: 20 }
  const first = buildRunPrompt({ task, trigger: 'schedule', firedAt: Date.now(), previous: null, publicUrl: '' })
  assert.match(first, /nobody is at the keyboard/)
  assert.match(first, /first run/)
  assert.match(first, /20 min/)

  const next = buildRunPrompt({
    task,
    trigger: 'manual',
    firedAt: Date.now(),
    previous: { startedAt: Date.now() - MINUTE, status: 'succeeded', conversationId: 'c1', summary: 'Rien de neuf.', error: null },
    publicUrl: 'https://sillage.example/',
  })
  assert.match(next, /started manually/)
  assert.match(next, /https:\/\/sillage\.example\/p\/p\/c\/c1/)
  assert.match(next, /> Rien de neuf\./)
  assert.match(next, /Compare à Rien de neuf\. \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}\)\./)
})

test('a due task opens a tagged session, then settles with the last reply as summary', async (t) => {
  const { db, scheduler, task, finish, runs, reload, sent } = await harness(t)
  const created = task({ kind: 'interval', minutes: 10 })
  const due = created.nextRunAt!

  await scheduler.tick(due - 1)
  assert.equal(runs().length, 0)

  await scheduler.tick(due)
  const [run] = runs()
  assert.equal(run?.status, 'running')
  assert.equal(run?.trigger, 'schedule')
  const thread = db.select().from(conversations).where(eq(conversations.id, run!.conversationId!)).get()!
  assert.equal(thread.scheduleId, created.id)
  assert.match(thread.title, /^Veille · \d{4}-/)
  assert.match(sent[0]!.text, /Sonde les CLI\.$/)
  assert.ok(reload(created.id).nextRunAt! > due)
  assert.ok(reload(created.id).lastRunAt)

  // While the thread runs nothing changes.
  await scheduler.tick(due + MINUTE)
  assert.equal(runs()[0]?.status, 'running')

  finish(thread.id, 'Aucune nouvelle version.')
  await scheduler.tick(due + 2 * MINUTE)
  assert.equal(runs()[0]?.status, 'succeeded')
  assert.equal(runs()[0]?.summary, 'Aucune nouvelle version.')
})

test('a run whose turn failed settles as failed, with the turn’s own error', async (t) => {
  const { db, log, scheduler, task, runs } = await harness(t)
  const ended = (conversationId: string, stopReason: string, outcome?: 'failed' | 'interrupted') => {
    log.append(conversationId, {
      type: 'turn.completed', stopReason, ...(outcome ? { outcome } : {}),
      costUsd: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0,
    })
    db.update(conversations).set({ status: 'idle' }).where(eq(conversations.id, conversationId)).run()
  }

  // A CLI error explains before the turn closes: the closing event is the last word, not the error.
  const failing = task({ kind: 'interval', minutes: 10 })
  await scheduler.tick(failing.nextRunAt!)
  const first = runs()[0]!.conversationId!
  log.append(first, { type: 'error', code: 'cli_error', message: 'API Error: 529 overloaded', recoverable: true })
  ended(first, 'success', 'failed')
  await scheduler.tick(failing.nextRunAt! + MINUTE)
  assert.equal(runs()[0]?.status, 'failed')
  assert.equal(runs()[0]?.error, 'API Error: 529 overloaded')

  // A journal from before `outcome`: the stop reason alone says the turn failed (Claude's cap).
  const capped = task({ kind: 'interval', minutes: 10 })
  await scheduler.tick(capped.nextRunAt!)
  const second = runs().find((run) => run.taskId === capped.id)!.conversationId!
  ended(second, 'error_max_turns')
  await scheduler.tick(capped.nextRunAt! + MINUTE)
  const cappedRun = runs().find((run) => run.taskId === capped.id)!
  assert.equal(cappedRun.status, 'failed')
  assert.match(cappedRun.error ?? '', /error_max_turns/)
})

test('a thread that has not started its turn yet is not mistaken for a finished one', async (t) => {
  const { db, scheduler, task, runs } = await harness(t)
  const created = task({ kind: 'interval', minutes: 10 })
  await scheduler.tick(created.nextRunAt!)
  db.update(conversations).set({ status: 'idle' }).run()

  await scheduler.tick(created.nextRunAt! + MINUTE)
  assert.equal(runs()[0]?.status, 'running')
})

test('overlap: skip records a skipped run, wait fires once the previous one is done', async (t) => {
  const { scheduler, task, finish, runs, reload } = await harness(t)
  const skipping = task({ kind: 'interval', minutes: 10 }, 'skip')
  await scheduler.tick(skipping.nextRunAt!)
  const second = reload(skipping.id).nextRunAt!
  await scheduler.tick(second)
  assert.deepEqual(runs().map((run) => run.status), ['running', 'skipped'])
  assert.ok(reload(skipping.id).nextRunAt! > second)

  finish(runs()[0]!.conversationId!, 'ok')
  await scheduler.tick(second + MINUTE)

  const waiting = task({ kind: 'interval', minutes: 10 }, 'wait')
  const mine = () => runs().filter((run) => run.taskId === waiting.id)
  await scheduler.tick(waiting.nextRunAt!)
  const dueAgain = reload(waiting.id).nextRunAt!
  await scheduler.tick(dueAgain)
  assert.equal(mine().length, 1)
  assert.equal(reload(waiting.id).nextRunAt, dueAgain)

  finish(mine()[0]!.conversationId!, 'ok')
  await scheduler.tick(dueAgain + MINUTE)
  assert.deepEqual(mine().map((run) => run.status).sort(), ['running', 'succeeded'])
})

test('a run that outlives its maximum duration is terminated', async (t) => {
  const { scheduler, task, runs, terminated } = await harness(t)
  const created = task({ kind: 'interval', minutes: 60 }, 'skip', 5)
  await scheduler.tick(created.nextRunAt!)
  const startedAt = runs()[0]!.startedAt

  await scheduler.tick(startedAt + 4 * MINUTE)
  assert.equal(runs()[0]?.status, 'running')

  await scheduler.tick(startedAt + 5 * MINUTE)
  assert.equal(runs()[0]?.status, 'timed_out')
  assert.deepEqual(terminated, [runs()[0]!.conversationId])
})

test('a one-off task fires once and pauses itself; a failed launch is recorded, not retried', async (t) => {
  const { db, scheduler, task, runs, reload, failNextSends } = await harness(t)
  const once = task({ kind: 'once', at: Date.now() + MINUTE })
  await scheduler.tick(once.nextRunAt!)
  assert.equal(runs().length, 1)
  assert.equal(reload(once.id).enabled, false)
  assert.equal(reload(once.id).nextRunAt, null)

  failNextSends()
  const broken = task({ kind: 'interval', minutes: 10 })
  await scheduler.tick(broken.nextRunAt!)
  const failed = runs().find((run) => run.taskId === broken.id)!
  assert.equal(failed.status, 'failed')
  assert.match(failed.error!, /CLI introuvable/)
  // The unneeded conversation was removed; the task awaits its next slot.
  assert.equal(db.select().from(conversations).where(eq(conversations.scheduleId, broken.id)).all().length, 0)
  assert.ok(reload(broken.id).nextRunAt! > broken.nextRunAt!)
})

test('the owner hears when a task starts failing, once per series of failures', async (t) => {
  const { scheduler, task, runs, finish, notified, resolved, failNextSends, restoreSends } = await harness(t)
  const nightly = task({ kind: 'interval', minutes: 60 })

  // The CLI is gone: three runs fail in a row, one notification.
  failNextSends()
  for (let i = 0; i < 3; i++) await scheduler.runNow(nightly.id)
  assert.equal(runs().filter((run) => run.status === 'failed').length, 3)
  assert.equal(notified.length, 1)
  assert.equal(notified[0]!.userId, 'owner')
  const toast = notified[0]!.notification.toast
  assert.equal(toast?.kind === 'scheduleFailed' ? toast.taskName : null, 'Veille')
  assert.match(toast?.kind === 'scheduleFailed' ? toast.error ?? '' : '', /CLI introuvable/)
  assert.equal(notified[0]!.notification.push.url, `/p/project/schedules/${nightly.id}`)
  assert.deepEqual(notified[0]!.notification.source, { type: 'schedule', id: nightly.id })
  assert.deepEqual(resolved, [])

  // It works again, then breaks again: a new series, a new notification.
  restoreSends()
  const run = await scheduler.runNow(nightly.id)
  finish(run.conversationId!, 'Rien de neuf.')
  await scheduler.tick(Date.now())
  assert.equal(runs().at(-1)!.status, 'succeeded')
  assert.deepEqual(resolved, [{ type: 'schedule', id: nightly.id }], 'The success settles the warning: Activity stops showing it')
  failNextSends()
  await scheduler.runNow(nightly.id)
  assert.equal(notified.length, 2)
})

test('a task whose added agent was turned off or removed fails with the name of that agent', async (t) => {
  const h = await harness(t)
  const agent = { source: 'command', launch: '{}', createdAt: 1, updatedAt: 1 } as const
  h.db.insert(acpAgents).values([{ ...agent, key: 'acp-goose', name: 'Goose', enabled: false }, { ...agent, key: 'acp-kimi', name: 'Kimi', removedAt: 2 }]).run()
  const agents = new AcpAgents({ db: h.db, root: join(h.dir, 'acp-agents'), secrets: new SecretStore(h.db, randomBytes(32)), check: () => Promise.reject(new Error('unused')), sessions: () => h.sessions })
  t.after(() => agents.close())
  const scheduler = new TaskScheduler({ db: h.db, config: h.config }, h.sessions, new AppEvents(), new AgentRegistry([], agents), h.log, h.notifications)
  const reasons = { 'acp-goose': 'Goose is turned off on this server.', 'acp-kimi': 'Kimi was removed from this server' }
  for (const [key, reason] of Object.entries(reasons) as ['acp-goose' | 'acp-kimi', string][]) {
    const task = createScheduledTask(h.db, new AppEvents(), { projectId: 'project', userId: 'owner' }, {
      name: key, agent: key, config: defaultConfigFor(key), prompt: 'x', cadence: { kind: 'interval', minutes: 60 }, overlapPolicy: 'skip', maxDurationMinutes: 30, enabled: true,
    })
    const run = await scheduler.runNow(task.id)
    assert.equal(run.status, 'failed')
    assert.ok(run.error!.includes(reason), run.error!)
    const toast = h.notified.at(-1)!.notification.toast
    assert.ok(toast?.kind === 'scheduleFailed' && toast.error?.includes(reason), 'the owner reads the same reason')
  }
  // Refused before anything was written or sent.
  assert.deepEqual([h.db.select().from(conversations).all(), h.sent], [[], []])
})

test('run now refuses to double a run in flight and leaves the schedule alone', async (t) => {
  const { scheduler, task, runs, reload } = await harness(t)
  const created = task({ kind: 'interval', minutes: 10 })

  const run = await scheduler.runNow(created.id)
  assert.equal(run.trigger, 'manual')
  assert.equal(reload(created.id).nextRunAt, created.nextRunAt)
  await assert.rejects(scheduler.runNow(created.id), /still in progress/)
  assert.equal(runs().length, 1)
})

test('a task comes with its latest runs and their number, and the ones before are read a page at a time', async (t) => {
  const h = await harness(t)
  const row = h.task({ kind: 'interval', minutes: 60 })
  h.db.insert(scheduledRuns).values(Array.from({ length: 45 }, (_, index) => ({
    id: `run-${index + 1}`,
    taskId: row.id,
    status: 'succeeded' as const,
    trigger: 'schedule' as const,
    scheduledFor: (index + 1) * MINUTE,
    startedAt: (index + 1) * MINUTE,
  }))).run()

  const dto = taskToDto(h.db, h.reload(row.id), 'https://sillage.example')
  assert.equal(dto.runCount, 45)
  assert.deepEqual([dto.runs.length, dto.runs[0]!.id, dto.runs.at(-1)!.id], [20, 'run-45', 'run-26'])

  const second = listTaskRuns(h.db, row.id, dto.runs.at(-1)!.startedAt)
  assert.deepEqual([second.length, second[0]!.id, second.at(-1)!.id], [20, 'run-25', 'run-6'])
  const last = listTaskRuns(h.db, row.id, second.at(-1)!.startedAt)
  assert.deepEqual([last.length, last.at(-1)!.id], [5, 'run-1'])
})

test('deleting a task archives its threads and hands them back to the ordinary list', async (t) => {
  const { db, scheduler, task } = await harness(t)
  const created = task({ kind: 'interval', minutes: 10 })
  await scheduler.runNow(created.id)

  const running = deleteScheduledTask(db, new AppEvents(), created.id)
  const [thread] = db.select().from(conversations).all()
  assert.deepEqual(running, [thread!.id])
  assert.equal(thread?.scheduleId, null)
  assert.ok(thread?.archivedAt)
  assert.equal(db.select().from(scheduledRuns).all().length, 0)
})

test('update_schedule moves only the model or effort it is given, and a new CLI starts from project defaults', async (t) => {
  const { db, config, task } = await harness(t)
  const created = task({ kind: 'interval', minutes: 60 })
  // The user gave this task more latitude than project defaults: an agent's model change keeps it.
  db.update(scheduledTasks).set({ config: JSON.stringify({ ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'bypassPermissions' }) }).where(eq(scheduledTasks.id, created.id)).run()
  const configs = {
    parseAgent: (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback),
    launchConfig: async (agent: string) => (agent === 'claude'
      ? { ...DEFAULT_CLAUDE_CONFIG, model: 'claude-opus-5-5', effort: 'high' }
      : { ...DEFAULT_CODEX_CONFIG, model: 'gpt-6' }),
  } as unknown as LaunchConfigs
  const requests = new ScheduleRequests({ db, config }, new AppEvents(), configs)
  const requester = { id: 'parent', userId: 'owner', agent: 'claude', worktreeId: null, topicId: null, scheduleId: null, title: 'Session', projectId: 'project' } as const
  const project = db.select().from(projects).where(eq(projects.id, 'project')).get()!
  const stored = () => JSON.parse(db.select().from(scheduledTasks).where(eq(scheduledTasks.id, created.id)).get()!.config)

  await requests.updateSchedule(requester, project, { task: created.id, model: 'opus' })
  assert.equal(stored().model, 'claude-opus-5-5')
  assert.equal(stored().effort, 'medium', 'effort was not asked for')
  assert.equal(stored().permissionMode, 'bypassPermissions')

  await requests.updateSchedule(requester, project, { task: created.id, effort: 'high' })
  assert.equal(stored().effort, 'high')

  const switched = await requests.updateSchedule(requester, project, { task: created.id, agent: 'codex' })
  assert.match(switched, /updated, id .*: CLI\./)
  assert.equal(stored().agent, 'codex')
  assert.equal(db.select().from(scheduledTasks).where(eq(scheduledTasks.id, created.id)).get()!.agent, 'codex')
})

test('schedule_task creates a task from a session, within the agent guard rails', async (t) => {
  const { db, dbPath, sessions, registry, config, scheduler } = await harness(t)
  db.insert(conversations).values({
    id: 'parent', projectId: 'project', userId: 'owner', title: 'Session', agent: 'claude', config: '{}', status: 'running',
    createdAt: 1, updatedAt: Date.now(),
  }).run()
  db.insert(conversations).values({
    id: 'scheduled', projectId: 'project', userId: 'owner', title: 'Tir', agent: 'claude', config: '{}', status: 'running',
    scheduleId: 'some-task', createdAt: 1, updatedAt: Date.now(),
  }).run()
  const requests = new AgentRequests({ db, config }, { events: new AppEvents(), sessions, registry, tasks: scheduler })

  const mcp = async (from: string, args: object, tool = 'schedule_task') => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: 'project', SILLAGE_MCP_CONVERSATION: from },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) + '\n')
    const deadline = Date.now() + 10000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    return JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  }

  const created = await mcp('parent', { name: 'Veille des CLI', prompt: 'Sonde les binaires.', cron: '0 9 * * 1' })
  assert.equal(created.isError, undefined, created.content[0]?.text)
  assert.match(created.content[0]!.text, /Scheduled task “Veille des CLI” created/)
  // Defaults use manual permissions: responses must disclose this.
  assert.match(created.content[0]!.text, /nobody will provide/)
  const row = db.select().from(scheduledTasks).get()!
  assert.equal(row.createdByConversationId, 'parent')
  assert.deepEqual(JSON.parse(row.cadence), { kind: 'cron', expression: '0 9 * * 1' })
  assert.equal(new Date(row.nextRunAt!).getDay(), 1)

  const tooTight = await mcp('parent', { name: 'x', prompt: 'x', every_minutes: 5 })
  assert.equal(tooTight.isError, true)
  assert.match(tooTight.content[0]!.text, /minimum 15 minutes/)

  const tightCron = await mcp('parent', { name: 'x', prompt: 'x', cron: '* * * * *' })
  assert.match(tightCron.content[0]!.text, /too frequent/)

  const ambiguous = await mcp('parent', { name: 'x', prompt: 'x', every_minutes: 60, cron: '0 9 * * 1' })
  assert.match(ambiguous.content[0]!.text, /exactly one cadence/)

  // Windows: agents write snake_case with defaults, the daemon stores the protocol's shape.
  const morning = await mcp('parent', { name: 'Matin', prompt: 'x', windows: [{ from: '09:00', to: '12:00', times: 5 }], timezone: 'Europe/Paris' })
  assert.equal(morning.isError, undefined, morning.content[0]?.text)
  assert.match(morning.content[0]!.text, /5 random runs per day between 09:00 and 12:00/)
  assert.match(morning.content[0]!.text, /Following runs: /)
  const windowsRow = db.select().from(scheduledTasks).where(eq(scheduledTasks.name, 'Matin')).get()!
  const stored = JSON.parse(windowsRow.cadence)
  assert.equal(stored.kind, 'windows')
  assert.equal(stored.timeZone, 'Europe/Paris')
  // Automatic spacing would be 18 minutes; agents keep the 15-minute floor, which already holds.
  assert.deepEqual(stored.rules, [{ days: [1, 2, 3, 4, 5, 6, 7], from: '09:00', to: '12:00', mode: 'random', count: 5, per: 'day' }])
  db.delete(scheduledTasks).where(eq(scheduledTasks.id, windowsRow.id)).run()

  // Without a zone, the hours are read in the one the account chose.
  writeDateFormat(db, 'owner', { timeZone: 'Asia/Tokyo' })
  await mcp('parent', { name: 'Tokyo', prompt: 'x', windows: [{ from: '09:00', to: '12:00', times: 5 }] })
  const atHome = db.select().from(scheduledTasks).where(eq(scheduledTasks.name, 'Tokyo')).get()!
  assert.equal(JSON.parse(atHome.cadence).timeZone, 'Asia/Tokyo')
  db.delete(scheduledTasks).where(eq(scheduledTasks.id, atHome.id)).run()

  const crowded = await mcp('parent', { name: 'x', prompt: 'x', windows: [{ from: '09:00', to: '10:00', times: 10 }] })
  assert.equal(crowded.isError, true)
  assert.match(crowded.content[0]!.text, /windows\[0\].*Too many runs/)
  const jittery = await mcp('parent', { name: 'x', prompt: 'x', windows: [{ every_minutes: 20, jitter_minutes: 5 }] })
  assert.match(jittery.content[0]!.text, /too frequent: runs must stay 15 minutes apart \(10 here\)/)
  // Identical runs merge into one; runs ten minutes apart are two.
  const overlapping = await mcp('parent', { name: 'x', prompt: 'x', windows: [{ every_minutes: 60 }, { from: '00:10', to: '00:10', every_minutes: 60 }] })
  assert.match(overlapping.content[0]!.text, /windows overlap/)
  const bothModes = await mcp('parent', { name: 'x', prompt: 'x', windows: [{ times: 2, every_minutes: 60 }] })
  assert.match(bothModes.content[0]!.text, /exactly one of `times`/)

  const selfReplicating = await mcp('scheduled', { name: 'x', prompt: 'x', every_minutes: 60 })
  assert.equal(selfReplicating.isError, true)
  assert.match(selfReplicating.content[0]!.text, /itself a scheduled run/)

  assert.equal(db.select().from(scheduledTasks).all().length, 1)

  // list_schedules then update_schedule: an agent finds a task and changes it as the form would.
  const listed = await mcp('parent', {}, 'list_schedules')
  assert.match(listed.content[0]!.text, /“Veille des CLI”, id [0-9a-f-]{36}: active\./)
  assert.match(listed.content[0]!.text, /cron pattern `0 9 \* \* 1`/)
  const update = (args: object, from = 'parent') => mcp(from, args, 'update_schedule')
  const reloadTask = () => db.select().from(scheduledTasks).where(eq(scheduledTasks.name, 'Veille des CLI')).get()!

  const changed = await update({ task: 'veille des cli', windows: [{ days: [1, 2, 3, 4, 5], from: '09:00', to: '12:00', times: 3 }], timezone: 'Europe/Paris', max_duration_minutes: 45, overlap: 'wait' })
  assert.equal(changed.isError, undefined, changed.content[0]?.text)
  assert.match(changed.content[0]!.text, /“Veille des CLI” updated, id [0-9a-f-]{36}: cadence, maximum duration, overlap\./)
  assert.match(changed.content[0]!.text, /Following runs: /)
  let edited = reloadTask()
  const drawn = JSON.parse(edited.cadence)
  assert.equal(drawn.kind, 'windows')
  assert.equal(edited.maxDurationMinutes, 45)
  assert.equal(edited.overlapPolicy, 'wait')
  assert.ok(edited.nextRunAt)

  // A new draw keeps the windows; a time zone alone moves them.
  assert.equal((await update({ task: edited.id, redraw: true, timezone: 'America/New_York' })).isError, undefined)
  const moved = JSON.parse(reloadTask().cadence)
  assert.notEqual(moved.seed, drawn.seed)
  assert.equal(moved.timeZone, 'America/New_York')
  assert.deepEqual(moved.rules, drawn.rules)

  // A script an agent writes waits for review, as on creation; pausing disarms the task.
  const scripted = await update({ task: edited.id, check_script: 'exit 0', enabled: false })
  assert.match(scripted.content[0]!.text, /check script, paused\./)
  assert.match(scripted.content[0]!.text, /awaits user approval/)
  edited = reloadTask()
  assert.equal(edited.checkScript, 'exit 0')
  assert.equal(edited.checkApprovedAt, null)
  assert.equal(edited.checkProposedBy, 'parent')
  assert.equal(edited.enabled, false)
  assert.equal(edited.nextRunAt, null)

  assert.match((await update({ task: edited.id })).content[0]!.text, /Nothing to change/)
  assert.match((await update({ task: 'Inconnue', enabled: true })).content[0]!.text, /No task “Inconnue”.*“Veille des CLI”/)
  assert.match((await update({ task: edited.id, every_minutes: 5 })).content[0]!.text, /minimum 15 minutes/)

  // A run paces itself: the cadence of its own task, nothing else, and no other task.
  assert.equal((await update({ task: edited.id, enabled: true })).isError, undefined)
  db.insert(conversations).values({
    id: 'run', projectId: 'project', userId: 'owner', title: 'Tir', agent: 'claude', config: '{}', status: 'running',
    scheduleId: edited.id, createdAt: 1, updatedAt: Date.now(),
  }).run()
  const runStart = Date.now() - 10 * 60_000
  db.update(scheduledTasks).set({ lastRunAt: runStart }).where(eq(scheduledTasks.id, edited.id)).run()
  const paced = await update({ every_minutes: 120 }, 'run')
  assert.equal(paced.isError, undefined, paced.content[0]?.text)
  assert.match(paced.content[0]!.text, /changed the cadence of its own task/)
  assert.deepEqual(JSON.parse(reloadTask().cadence), { kind: 'interval', minutes: 120 })
  assert.equal(reloadTask().nextRunAt, runStart + 120 * 60_000, 'the delay counts from the start of the run')
  assert.match((await update({ prompt: 'Autre chose', every_minutes: 60 }, 'run')).content[0]!.text, /only its own task's cadence, not `prompt`/)
  assert.match((await update({ at: '2030-01-01T09:00:00+01:00' }, 'run')).content[0]!.text, /single date would end the task/)
  assert.match((await update({ task: edited.id, every_minutes: 60 }, 'scheduled')).content[0]!.text, /“Veille des CLI” is another task/)
  assert.match((await update({ every_minutes: 60 }, 'scheduled')).content[0]!.text, /no longer exists/)
  assert.match((await update({ every_minutes: 60 })).content[0]!.text, /`task` parameter is required/)

  // run_schedule: the test run an agent offers, under the button's rules.
  const runTask = (args: object, from = 'parent') => mcp(from, args, 'run_schedule')
  assert.match((await runTask({ task: edited.id })).content[0]!.text, /awaits user approval.*`skip_check: true`/)
  const armedBefore = reloadTask().nextRunAt
  const started = await runTask({ task: 'Veille des CLI', skip_check: true })
  assert.equal(started.isError, undefined, started.content[0]?.text)
  const manual = db.select().from(scheduledRuns).where(eq(scheduledRuns.taskId, edited.id)).all().at(-1)!
  assert.equal(manual.trigger, 'manual')
  assert.ok(manual.conversationId)
  assert.match(started.content[0]!.text, /Run of “Veille des CLI” started, id .*, without its check script\./)
  assert.ok(started.content[0]!.text.includes(`session:${manual.conversationId}`))
  assert.equal(reloadTask().nextRunAt, armedBefore, 'a test run leaves the schedule alone')
  assert.match((await runTask({ task: edited.id, skip_check: true })).content[0]!.text, /still in progress/)
  assert.match((await runTask({ task: edited.id, skip_check: true }, 'run')).content[0]!.text, /itself a scheduled run/)
  db.insert(scheduledTasks).values({ ...edited, id: 'hook', name: 'Hook', cadence: JSON.stringify({ kind: 'webhook' }) }).run()
  assert.match((await update({ task: 'Hook', every_minutes: 60 })).content[0]!.text, /webhook automation: calls start it/)
  db.delete(scheduledTasks).where(eq(scheduledTasks.id, 'hook')).run()

  // The cap bounds what agents add: tasks the user created never lock agents out (card #117).
  const template = db.select().from(scheduledTasks).get()!
  for (let i = 0; i < 20; i++) {
    db.insert(scheduledTasks).values({ ...template, id: `ui-${i}`, name: `UI ${i}`, createdByConversationId: null }).run()
  }
  const beside = await mcp('parent', { name: 'Beside the user', prompt: 'x', every_minutes: 60 })
  assert.equal(beside.isError, undefined, beside.content[0]?.text)
  db.update(scheduledTasks).set({ createdByConversationId: 'parent' }).run()
  const capped = await mcp('parent', { name: 'One too many', prompt: 'x', every_minutes: 60 })
  assert.equal(capped.isError, true)
  assert.match(capped.content[0]!.text, /agents already created 20/)
})

test('runCheck turns the exit code into a verdict and keeps the output', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-check-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const context = {
    taskId: 'task',
    taskName: 'Veille',
    projectId: 'project',
    cwd: dir,
    stateDir: join(dir, 'state'),
    firedAt: Date.now(),
    trigger: 'schedule' as const,
    previous: null,
    timeoutMs: 20_000,
  }

  const launch = await runCheck('echo "nouvelle version"; echo oops >&2', context)
  assert.equal(launch.verdict, 'launch')
  assert.equal(launch.exitCode, 0)
  assert.equal(launch.stdout.trim(), 'nouvelle version')
  assert.equal(launch.stderr.trim(), 'oops')

  const skip = await runCheck(`echo "rien de neuf"; exit ${CHECK_SKIP_EXIT_CODE}`, context)
  assert.equal(skip.verdict, 'skip')

  // Crashes must never count as 'nothing to do'.
  const crash = await runCheck('exit 1', context)
  assert.equal(crash.verdict, 'error')
  assert.equal(crash.exitCode, 1)

  const python = await runCheck('#!/usr/bin/env python3\nimport os\nprint(os.environ["SILLAGE_TASK_NAME"])', context)
  assert.equal(python.stdout.trim(), 'Veille')

  const slow = await runCheck('sleep 30', { ...context, timeoutMs: 300 })
  assert.equal(slow.verdict, 'error')
  assert.equal(slow.timedOut, true)
  assert.ok(slow.durationMs < 10_000)
})

test('runCheck keeps its state between runs, but an essay works on a copy', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-check-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const context = {
    taskId: 'task', taskName: 'Veille', projectId: 'project', cwd: dir, stateDir: join(dir, 'state'),
    firedAt: Date.now(), trigger: 'schedule' as const, previous: null, timeoutMs: 20_000,
  }
  const script = `last=$(cat "$SILLAGE_STATE_DIR/seen" 2>/dev/null); [ "$last" = "1.2" ] && exit ${CHECK_SKIP_EXIT_CODE}; echo 1.2 > "$SILLAGE_STATE_DIR/seen"; echo "1.2 publiée"`

  assert.equal((await runCheck(script, { ...context, trigger: 'test' })).verdict, 'launch')
  // Trials leave no state: real runs still see new work.
  assert.equal((await runCheck(script, context)).verdict, 'launch')
  assert.equal((await runCheck(script, context)).verdict, 'skip')
})

/** A check that starts a child of its own, then waits: what an abort has to end, as a group. */
const LINGERING_CHECK = 'sleep 30 & echo $! > sleep.pid; echo $$ > shell.pid; wait'

test('an aborted script ends with what it started, SIGKILLed when it ignores SIGTERM', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-check-abort-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const abort = new AbortController()
  // Ignored signals are inherited: the sleep ignores SIGTERM too.
  const pending = runScript(`trap '' TERM; ${LINGERING_CHECK}`, { cwd: dir, env: {}, timeoutMs: 60_000, description: 'test', signal: abort.signal })
  const [shell, sleep] = await writtenPids(dir, ['shell.pid', 'sleep.pid'])
  killAfter(t, shell!, sleep!)
  assert.ok(running(shell!) && running(sleep!))

  const aborted = Date.now()
  abort.abort()
  const result = await pending
  assert.ok(Date.now() - aborted >= 900, 'SIGTERM was ignored: SIGKILL ended the group after the grace')
  assert.ok(await goneWithin(shell!))
  assert.ok(await goneWithin(sleep!))
  assert.equal(result.exitCode, null)
  assert.equal(result.timedOut, false)
  assert.match(result.stderr, /Interrupted: Sillage stopped/)

  // Aborted before it starts, a script starts nothing.
  const late = await runScript('touch started', { cwd: dir, env: {}, timeoutMs: 60_000, description: 'test', signal: abort.signal })
  assert.equal(existsSync(join(dir, 'started')), false)
  assert.equal(late.exitCode, null)
})

test('a check is signalled through its group, and on Windows never through the ID of a root already gone', () => {
  const calls: unknown[] = []
  const kill = (pid: number, signal: NodeJS.Signals, platform?: NodeJS.Platform) => { calls.push([pid, signal, platform]) }
  const alive = { pid: 42, exitCode: null, signalCode: null }
  const exited = { pid: 42, exitCode: 1, signalCode: null }
  const killed = { pid: 42, exitCode: null, signalCode: 'SIGTERM' as const }
  signalCheckTree(alive, 'SIGTERM', { platform: 'win32', kill })
  // `taskkill` ended the tree at once; Windows may since have given its root's ID to another process.
  signalCheckTree(exited, 'SIGKILL', { platform: 'win32', kill })
  signalCheckTree(killed, 'SIGKILL', { platform: 'win32', kill })
  // A process group outlives its leader while what the script started still runs.
  signalCheckTree(exited, 'SIGKILL', { platform: 'linux', kill })
  signalCheckTree({ pid: undefined, exitCode: null, signalCode: null }, 'SIGTERM', { platform: 'linux', kill })
  assert.deepEqual(calls, [[42, 'SIGTERM', 'win32'], [42, 'SIGKILL', 'linux']])
})

test('stopping the scheduler ends a check still running; its run stays checking for the next start', async (t) => {
  const { dir, scheduler, checkedTask, runs, sent, notified } = await harness(t)
  const task = checkedTask(LINGERING_CHECK)
  assert.equal((await scheduler.runNow(task.id)).status, 'checking')
  const [shell, sleep] = await writtenPids(dir, ['shell.pid', 'sleep.pid'])
  killAfter(t, shell!, sleep!)

  await scheduler.stop()
  // Its own process group, and under systemd its own scope: nothing but the stop ended them.
  assert.ok(await goneWithin(shell!), 'the check outlived the scheduler')
  assert.ok(await goneWithin(sleep!), 'what the check started outlived the scheduler')
  // Ended, not failed: no verdict, no failure announced, no session.
  assert.deepEqual(runs().map((run) => run.status), ['checking'])
  assert.deepEqual(notified, [])
  assert.deepEqual(sent, [])

  // A form's trial during shutdown starts nothing either.
  const trial = await scheduler.testCheck('touch tried', {
    taskId: task.id, taskName: task.name, projectId: 'project', cwd: dir, stateDir: join(dir, 'state'),
    firedAt: Date.now(), trigger: 'test', previous: null, timeoutMs: 20_000,
  })
  assert.equal(trial.verdict, 'error')
  assert.equal(existsSync(join(dir, 'tried')), false)
})

test('a checked task only wakes the LLM when its script says so', async (t) => {
  const { db, scheduler, checkedTask, settled, runs, sent, reload } = await harness(t)

  const quiet = checkedTask(`echo "Toujours 0.160.1"; exit ${CHECK_SKIP_EXIT_CODE}`)
  await scheduler.tick(quiet.nextRunAt!)
  const [skipped] = await settled(quiet.id)
  assert.equal(skipped?.status, 'skipped')
  assert.equal(skipped?.error, 'Toujours 0.160.1')
  assert.equal(skipped?.conversationId, null)
  assert.equal(sent.length, 0)
  // Cadence advanced: skipped runs still count as runs.
  assert.ok(reload(quiet.id).nextRunAt! > quiet.nextRunAt!)

  const busy = checkedTask('echo "Codex 0.161.0 publiée"', { prompt: 'Analyse : {{check_output}}' })
  await scheduler.tick(busy.nextRunAt!)
  const [launched] = await settled(busy.id)
  assert.equal(launched?.status, 'running')
  assert.equal(launched?.checkExitCode, 0)
  assert.ok(launched?.conversationId)
  assert.equal(db.select().from(conversations).where(eq(conversations.id, launched!.conversationId!)).get()?.scheduleId, busy.id)
  // Output referenced by instructions is not repeated in headers.
  assert.match(sent[0]!.text, /Analyse : Codex 0\.161\.0 publiée$/)
  assert.doesNotMatch(sent[0]!.text, /Its output:/)

  const broken = checkedTask('echo "registre injoignable" >&2; exit 3')
  await scheduler.tick(broken.nextRunAt!)
  const [failed] = await settled(broken.id)
  assert.equal(failed?.status, 'failed')
  assert.match(failed!.error!, /code 3\) : registre injoignable/)
  assert.equal(runs().filter((run) => run.conversationId).length, 1)
})

test('a check that has something to tell notifies the owner, and no session starts', async (t) => {
  const { dir, scheduler, checkedTask, settled, sent, notified, resolved } = await harness(t)
  assert.equal(verdictOf(11, false), 'notify')
  await writeFile(join(dir, 'report.md'), '# Published\n')
  const notices = () => notified.filter((entry) => entry.notification.kind === 'notice').map((entry) => entry.notification)

  // JSON, with a file from the project and one the script kept in its state directory.
  const watch = checkedTask([
    `printf 'png' > "$SILLAGE_STATE_DIR/shot.png"`,
    `printf '{"title":"Extension published","body":"Sillage is live on the store.","details":"Review took **two days**.","links":[{"label":"Store","url":"https://example.test/store"}],"files":["report.md","%s/shot.png"]}' "$SILLAGE_STATE_DIR"`,
    'exit 11',
  ].join('\n'))
  await scheduler.tick(watch.nextRunAt!)
  const [run] = await settled(watch.id)
  assert.equal(run?.status, 'notified')
  assert.equal(run?.conversationId, null)
  assert.equal(run?.summary, 'Extension published — Sillage is live on the store.')
  assert.equal(sent.length, 0, 'No session, no tokens')
  const [notice] = notices()
  assert.deepEqual(notice!.source, { type: 'schedule', id: watch.id })
  assert.equal(notice!.markdown, 'Review took **two days**.')
  assert.deepEqual(notice!.attachments?.map((file) => [file.filename, file.content.toString()]), [['report.md', '# Published\n'], ['shot.png', 'png']])
  assert.deepEqual(notice!.actions, [{ id: 'link-0', kind: 'open', to: 'https://example.test/store', text: 'Store' }])
  assert.deepEqual(notice!.toast, {
    kind: 'notice', title: 'Extension published', body: 'Sillage is live on the store.', conversationId: null, taskId: watch.id,
    projectId: 'project', projectName: 'project', sourceLabel: 'Veille', sourceKind: 'schedule',
  })
  assert.deepEqual(resolved.at(-1), { type: 'schedule', id: watch.id }, 'Having something to tell is a success: a failure series ends')

  // Plain text, the shell's quick form: the first line is the title, the next the body.
  const plain = checkedTask('echo "Codex 0.175.0 is out"; echo "Faster resumes."; exit 11')
  await scheduler.tick(plain.nextRunAt!)
  await settled(plain.id)
  assert.deepEqual([notices()[1]!.push.title, notices()[1]!.push.body, notices()[1]!.markdown], ['Codex 0.175.0 is out', 'Faster resumes.', undefined])

  // A title alone: the push names the task that spoke.
  const bare = checkedTask('echo "Done"; exit 11')
  await scheduler.tick(bare.nextRunAt!)
  await settled(bare.id)
  const bareNotice = notices()[2]!
  assert.equal(bareNotice.push.body, 'Veille')
  assert.equal(bareNotice.toast?.kind === 'notice' ? bareNotice.toast.body : null, '')

  // Output the notice cannot carry fails the run, which says why, and nothing is sent.
  const refused = checkedTask(`echo '{"title":"x","links":[{"label":"a","url":"javascript:alert(1)"}]}'; exit 11`)
  await scheduler.tick(refused.nextRunAt!)
  const [failed] = await settled(refused.id)
  assert.equal(failed?.status, 'failed')
  assert.match(failed!.error!, /^The check asked to notify, but links\[0\]\.url must be an https:\/\/ address/)
  assert.ok(notified.some((entry) => entry.notification.kind === 'scheduleFailed' && entry.notification.source?.id === refused.id))
  const outside = checkedTask(`echo '{"title":"x","files":["/etc/hostname"]}'; exit 11`)
  await scheduler.tick(outside.nextRunAt!)
  const [escaped] = await settled(outside.id)
  assert.match(escaped!.error!, /must lie inside SILLAGE_STATE_DIR/)
  assert.equal(notices().length, 3)
})

test('a check’s plain notify output is cut to fit, its JSON is held to the limits', () => {
  const long = parseCheckNotice(`${'T'.repeat(100)}\nFirst line of the body.\n${'More text. '.repeat(40)}`)
  assert.equal(long.title.length, 80)
  assert.ok(long.title.endsWith('…'))
  assert.equal(long.body, 'First line of the body.')
  assert.match(long.details!, /^First line of the body\.\nMore text\./, 'The whole text stays readable in the history')
  assert.throws(() => parseCheckNotice(JSON.stringify({ title: 'x', body: 'b'.repeat(301) })), /`body` is 301 characters long/)
  assert.throws(() => parseCheckNotice('{"title":'), /does not parse/)
  assert.throws(() => parseCheckNotice('   '), /printed nothing/)
})

test('a check written by an agent does not run before someone approves it', async (t) => {
  const { db, scheduler, checkedTask, settled, sent, reload } = await harness(t)
  const marker = join(tmpdir(), `sillage-check-marker-${Date.now()}`)
  t.after(() => rm(marker, { force: true }))
  const proposed = checkedTask(`touch ${marker}`, { byAgent: true })
  assert.equal(proposed.checkApprovedAt, null)
  assert.equal(proposed.checkProposedBy, 'agent-conversation')

  await scheduler.tick(proposed.nextRunAt!)
  const [blocked] = await settled(proposed.id)
  assert.equal(blocked?.status, 'skipped')
  assert.match(blocked!.error!, /awaiting approval/)
  assert.equal(sent.length, 0)
  await assert.rejects(stat(marker))

  // Reject approving text changed since display.
  assert.throws(() => approveScheduleCheck(db, new AppEvents(), reload(proposed.id), 'echo autre chose'), /changed/)
  approveScheduleCheck(db, new AppEvents(), reload(proposed.id), `touch ${marker}`)
  await scheduler.runNow(proposed.id)
  await settled(proposed.id)
  await stat(marker)
  assert.equal(sent.length, 1)

  // Interface script rewrites approve them; agent rewrites make them proposed again.
  const edited = updateScheduledTask(db, new AppEvents(), reload(proposed.id), { checkScript: 'exit 0' }, 'agent-conversation')
  assert.equal(edited.checkApprovedAt, null)
  assert.ok(updateScheduledTask(db, new AppEvents(), edited, { checkScript: 'exit 10' }).checkApprovedAt)
})

test('run now can skip the check, and a restart closes a check left in flight', async (t) => {
  const { db, scheduler, checkedTask, sent, runs } = await harness(t)
  const gated = checkedTask(`exit ${CHECK_SKIP_EXIT_CODE}`)

  const forced = await scheduler.runNow(gated.id, { skipCheck: true })
  assert.equal(forced.status, 'running')
  assert.equal(forced.checkDurationMs, null)
  assert.equal(sent.length, 1)

  db.update(scheduledRuns).set({ status: 'checking' }).where(eq(scheduledRuns.id, forced.id)).run()
  scheduler.start()
  scheduler.stop()
  const [closed] = runs()
  assert.equal(closed?.status, 'failed')
  assert.match(closed!.error!, /restart/)
})

test('schedule_task can propose a check, which waits for the user', async (t) => {
  const { db, dbPath, sessions, registry, config } = await harness(t)
  db.insert(conversations).values({
    id: 'parent', projectId: 'project', userId: 'owner', title: 'Session', agent: 'claude', config: '{}', status: 'running',
    createdAt: 1, updatedAt: Date.now(),
  }).run()
  const requests = new AgentRequests({ db, config }, { events: new AppEvents(), sessions, registry })
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
    env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: 'project', SILLAGE_MCP_CONVERSATION: 'parent' },
  })
  let stdout = ''
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
  child.stdin.write(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'schedule_task', arguments: { name: 'Veille Codex', prompt: 'Analyse {{check_output}}', cron: '0 9 * * *', check_script: 'npm view @openai/codex version' } },
  }) + '\n')
  const deadline = Date.now() + 10000
  while (!stdout.includes('\n') && Date.now() < deadline) {
    await requests.sweep()
    await new Promise((done) => setTimeout(done, 50))
  }
  child.kill()
  const result = JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  assert.equal(result.isError, undefined, result.content[0]?.text)
  assert.match(result.content[0]!.text, /awaits user approval/)
  const row = db.select().from(scheduledTasks).get()!
  assert.equal(row.checkScript, 'npm view @openai/codex version')
  assert.equal(row.checkApprovedAt, null)
  assert.equal(row.checkProposedBy, 'parent')
})

test('a personal task runs as its creator’s personal session, in its own directory kept across runs', async (t) => {
  const { db, config, scheduler, runs, finish, sent, notified, failNextSends } = await harness(t)
  const personal = createScheduledTask(
    db,
    new AppEvents(),
    { personal: { dataDir: config.paths.data }, userId: 'owner' },
    { name: 'Revue du matin', agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, prompt: 'Résume mes notes.', cadence: { kind: 'interval', minutes: 60 }, overlapPolicy: 'skip', maxDurationMinutes: 30, enabled: true },
  )
  assert.equal(personal.projectId, null)
  const workspace = db.select().from(personalWorkspaces).where(eq(personalWorkspaces.id, personal.workspaceId!)).get()!
  assert.equal(workspace.userId, 'owner')
  assert.equal(workspace.name, 'Revue du matin')
  assert.ok(workspace.path.startsWith(join(config.paths.data, 'discussions', 'owner')))
  assert.ok((await stat(workspace.path)).isDirectory())

  await scheduler.tick(personal.nextRunAt!)
  const first = db.select().from(conversations).where(eq(conversations.id, runs()[0]!.conversationId!)).get()!
  assert.deepEqual([first.projectId, first.workspaceId, first.scheduleId, first.userId], [null, personal.workspaceId, personal.id, 'owner'])
  assert.match(sent[0]!.text, /personal task of the user, outside any project/)
  assert.doesNotMatch(sent[0]!.text, /create_card/)

  finish(first.id, 'Trois notes.')
  await scheduler.tick(Date.now())
  const again = await scheduler.runNow(personal.id)
  assert.match(sent[1]!.text, new RegExp(`https://sillage.example/discussions/${first.id}`), 'The previous run’s link has no project segment')
  const second = db.select().from(conversations).where(eq(conversations.id, again.conversationId!)).get()!
  assert.equal(second.workspaceId, personal.workspaceId, 'Both runs share the task’s directory')

  // Its failure warning leads to the Automations space: there is no project page to open.
  finish(second.id, 'ok')
  await scheduler.tick(Date.now())
  failNextSends()
  await scheduler.runNow(personal.id)
  assert.equal(notified[0]!.notification.push.url, `/automations/${personal.id}`)
  const toast = notified[0]!.notification.toast
  assert.equal(toast?.kind === 'scheduleFailed' ? toast.projectId : 'unset', null)
})

test('a personal task’s check runs in the task’s directory', async (t) => {
  const { db, config, scheduler, settled } = await harness(t)
  const personal = createScheduledTask(
    db,
    new AppEvents(),
    { personal: { dataDir: config.paths.data }, userId: 'owner' },
    { name: 'Veille perso', agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, prompt: 'x', cadence: { kind: 'interval', minutes: 60 }, overlapPolicy: 'skip', maxDurationMinutes: 30, enabled: true, checkScript: `pwd; echo "[$SILLAGE_PROJECT_ID]"; exit ${CHECK_SKIP_EXIT_CODE}` },
  )
  await scheduler.runNow(personal.id)
  const [run] = await settled(personal.id)
  const workspace = db.select().from(personalWorkspaces).where(eq(personalWorkspaces.id, personal.workspaceId!)).get()!
  assert.equal(run!.status, 'skipped')
  assert.equal(run!.checkOutput?.trim(), `${workspace.path}\n[]`)
})

test('from a personal discussion, the schedule tools act on the account’s personal tasks', async (t) => {
  const { db, dbPath, sessions, registry, config, scheduler } = await harness(t)
  db.insert(users).values({ id: 'other', username: 'other', displayName: 'other', passwordHash: '', createdAt: 1 }).run()
  const now = Date.now()
  for (const [id, userId] of [['mine', 'owner'], ['theirs', 'other']] as const) {
    db.insert(personalWorkspaces).values({ id: `ws-${id}`, userId, name: id, path: join(config.paths.data, id), createdAt: now }).run()
    db.insert(conversations).values({
      id, projectId: null, workspaceId: `ws-${id}`, userId, title: 'Discussion', agent: 'claude', config: '{}', status: 'running', createdAt: 1, updatedAt: now,
    }).run()
  }
  // A project task of the same account: a personal discussion naming no project does not reach it.
  createScheduledTask(db, new AppEvents(), { projectId: 'project', userId: 'owner' }, { name: 'Projet', agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, prompt: 'x', cadence: { kind: 'interval', minutes: 60 }, overlapPolicy: 'skip', maxDurationMinutes: 30, enabled: true })
  const requests = new AgentRequests({ db, config }, { events: new AppEvents(), sessions, registry, tasks: scheduler })

  const mcp = async (from: string, user: string, tool: string, args: object) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: '', SILLAGE_MCP_PERSONAL: '1', SILLAGE_MCP_CONVERSATION: from, SILLAGE_MCP_USER: user, SILLAGE_MCP_MEMORY_ROOT: join(config.paths.data, 'memory') },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) + '\n')
    const deadline = Date.now() + 10000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    return JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  }

  const created = await mcp('mine', 'owner', 'schedule_task', { name: 'Courriels', prompt: 'Trie mes courriels.', cron: '0 8 * * *' })
  assert.equal(created.isError, undefined, created.content[0]?.text)
  assert.match(created.content[0]!.text, /personal task: only this account sees it/)
  assert.match(created.content[0]!.text, /in the task's own directory, shared by its runs: \//)
  const row = db.select().from(scheduledTasks).where(eq(scheduledTasks.name, 'Courriels')).get()!
  assert.deepEqual([row.projectId, row.userId, row.createdByConversationId], [null, 'owner', 'mine'])
  assert.ok(row.workspaceId)

  const listed = await mcp('mine', 'owner', 'list_schedules', {})
  assert.match(listed.content[0]!.text, /1 task\(s\) among your personal ones/)
  assert.match(listed.content[0]!.text, /“Courriels”/)
  assert.doesNotMatch(listed.content[0]!.text, /“Projet”/)

  // Another account sees none of it, by list or by name.
  assert.match((await mcp('theirs', 'other', 'list_schedules', {})).content[0]!.text, /No scheduled task or automation among your personal ones/)
  const foreign = await mcp('theirs', 'other', 'update_schedule', { task: row.id, enabled: false })
  assert.equal(foreign.isError, true)
  assert.match(foreign.content[0]!.text, /No task .* among your personal tasks/)

  const paused = await mcp('mine', 'owner', 'update_schedule', { task: 'Courriels', enabled: false })
  assert.equal(paused.isError, undefined, paused.content[0]?.text)
  assert.equal(db.select().from(scheduledTasks).where(eq(scheduledTasks.id, row.id)).get()!.enabled, false)

  // Naming a project still reaches it.
  const inProject = await mcp('mine', 'owner', 'list_schedules', { project: 'project' })
  assert.match(inProject.content[0]!.text, /“Projet”/)
})

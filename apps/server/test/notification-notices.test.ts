import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import {
  agentRequests,
  attachments,
  boardLinks,
  cardIssues,
  cards,
  conversations,
  notificationRecords,
  openDatabase,
  projectActions,
  projects,
  runMigrations,
  personalWorkspaces,
  scheduledTasks,
  users,
} from '@sillage/db'
import { DEFAULT_BOARD_LINK_SETTINGS, NOTIFICATION_MAX_ATTACHMENT_BYTES, type InAppNotification, type NotificationAction, type NotificationDto, type PushPayload } from '@sillage/protocol'
import type { ActionRunner } from '../src/actions/actions.js'
import type { AgentRegistry } from '../src/agents/registry.js'
import { AttachmentStore } from '../src/attachments/store.js'
import type { Config } from '../src/config.js'
import { DecisionService } from '../src/decisions/service.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerNotificationRoutes } from '../src/http/routes/notifications.js'
import { NotificationActions } from '../src/notifications/actions.js'
import { Notifications } from '../src/notifications/dispatcher.js'
import type { PushService } from '../src/push/push-service.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { AppEvents } from '../src/events/app-events.js'

const RUN = '22222222-0000-4000-8000-000000000001'
const HUMAN = '22222222-0000-4000-8000-000000000002'
const BOARD = '22222222-0000-4000-8000-000000000003'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-notices-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const workspace = join(dir, 'project')
  await mkdir(join(workspace, 'reports'), { recursive: true })
  await mkdir(join(workspace, '.git'), { recursive: true })
  await writeFile(join(workspace, 'reports', 'summary.md'), '# Published\n')
  await writeFile(join(workspace, 'shot.png'), PNG)
  await writeFile(join(workspace, '.git', 'config'), '[core]\n')
  await writeFile(join(dir, 'secret.txt'), 'outside the tree')
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  for (const [id, name] of [['owner', 'Nico'], ['other', 'Other']] as const) db.insert(users).values({ id, username: id, displayName: name, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Nimbus', workspacePath: workspace, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const now = Date.now()
  db.insert(scheduledTasks).values({
    id: 'task', projectId: 'project', userId: 'owner', name: 'Store watch', agent: 'claude', config: '{}', prompt: 'p',
    cadence: JSON.stringify({ kind: 'interval', minutes: 60 }), executionMode: 'fresh', overlapPolicy: 'skip', maxDurationMinutes: 30,
    enabled: true, createdAt: now, updatedAt: now,
  }).run()
  const conversation = (id: string, extra: Partial<typeof conversations.$inferInsert> = {}) =>
    db.insert(conversations).values({ id, projectId: 'project', userId: 'owner', title: `Session ${id.slice(-1)}`, agent: 'claude', config: '{}', status: 'idle', createdAt: now, updatedAt: now, ...extra }).run()
  conversation(RUN, { scheduleId: 'task' })
  conversation(HUMAN)
  // Board maintenance: a session answering a tracked issue, under the link's owner.
  db.insert(cards).values({ id: 'card', projectId: 'project', number: 7, title: 'Crash', column: 'todo', createdBy: 'owner', createdAt: now, updatedAt: now }).run()
  conversation(BOARD, { cardId: 'card' })
  const { repo: _repo, sessionConfig: _config, ...linkSettings } = { repo: 'acme/app', ...DEFAULT_BOARD_LINK_SETTINGS }
  db.insert(boardLinks).values({ projectId: 'project', repo: 'acme/app', userId: 'other', ...linkSettings, sessionConfig: null, createdAt: now, updatedAt: now }).run()
  db.insert(cardIssues).values({
    cardId: 'card', projectId: 'project', repo: 'acme/app', number: 42, url: 'https://github.com/acme/app/issues/42', title: 'Crash', state: 'open',
    remoteUpdatedAt: new Date().toISOString(), responderId: BOARD,
  }).run()
  const action = (id: string, approved: boolean) => db.insert(projectActions).values({
    id, projectId: 'project', label: id === 'deploy' ? 'Deploy to staging' : 'Drop the database', kind: 'task', command: 'true',
    approvedAt: approved ? now : null, createdAt: now, updatedAt: now,
  }).run()
  action('deploy', true)
  action('drop', false)

  const pushed: PushPayload[] = []
  const toasts: InAppNotification[] = []
  const store = new AttachmentStore(db, join(dir, 'attachments'))
  const notifications = new Notifications(db, { notify: async (_user: string, payload: PushPayload) => { pushed.push(payload); return [] } } as unknown as PushService, { attachments: store, presence: { visibleEndpoints: () => new Set(), watchesVisibly: () => false, toast: (_user, notification) => { toasts.push(notification) }, decisionsChanged: () => {} } })
  const ctx = { db, config: {} as Config }
  const sessions = { sendMessage: async () => {} } as unknown as SessionManager
  const decisions = new DecisionService(ctx, sessions, notifications)
  const requests = new AgentRequests(ctx, { events: new AppEvents(), sessions, registry: {} as AgentRegistry, decisions, attachments: store, notifications })
  /** A personal session's request names no project. */
  const ask = async (conversationId: string, payload: object, projectId: string | null = 'project') => {
    const id = randomUUID()
    db.insert(agentRequests).values({ id, projectId, conversationId, kind: 'notify_user', payload: JSON.stringify(payload), createdAt: Date.now() }).run()
    await requests.sweep()
    return db.select().from(agentRequests).where(eq(agentRequests.id, id)).get()!
  }
  const tools = (conversationId: string, personal = false) => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: personal
        ? { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: '', SILLAGE_MCP_PERSONAL: '1', SILLAGE_MCP_CONVERSATION: conversationId, SILLAGE_MCP_USER: 'owner', SILLAGE_MCP_MEMORY_ROOT: dir }
        : { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: 'project', SILLAGE_MCP_CONVERSATION: conversationId },
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n',
      encoding: 'utf8',
      timeout: 10000,
    })
    assert.equal(result.status, 0, result.stderr)
    return (JSON.parse(result.stdout.trim().split('\n').pop()!) as { result: { tools: Array<{ name: string }> } }).result.tools.map((tool) => tool.name)
  }
  const records = () => db.select().from(notificationRecords).all()
  return { db, dir, workspace, notifications, decisions, pushed, toasts, ask, tools, records }
}

const notice = {
  title: 'Extension published',
  body: 'Sillage is live on the Chrome Web Store.',
  details: 'Review went through in **two days**. Next: card:7.',
  files: ['reports/summary.md', 'shot.png'],
  links: [{ label: 'Open the store', url: 'https://example.test/sillage' }],
  actions: [{ action: 'deploy' }],
}

test('notify_user: offered to autonomous sessions only', async (t) => {
  const { tools } = await harness(t)
  assert.ok(tools(RUN).includes('notify_user'), 'A scheduled run')
  assert.ok(tools(BOARD).includes('notify_user'), 'Board maintenance')
  assert.ok(!tools(HUMAN).includes('notify_user'), 'A person reads this thread')
})

test('notify_user: a run tells its task’s owner, with its text, files and buttons, once', async (t) => {
  const { ask, records, pushed, toasts, db } = await harness(t)
  const sent = await ask(RUN, notice)
  assert.equal(sent.isError, false, sent.result ?? '')
  assert.match(sent.result!, /Notification sent to Nico: “Extension published”, with 2 files/)

  const [kept] = records()
  assert.deepEqual([kept!.userId, kept!.kind, kept!.sourceType, kept!.sourceId, kept!.tag], ['owner', 'notice', 'schedule', 'task', `notice-${RUN}`])
  assert.equal(kept!.markdown, notice.details)
  assert.deepEqual(JSON.parse(kept!.actions) as NotificationAction[], [
    { id: 'link-0', kind: 'open', to: 'https://example.test/sillage', text: 'Open the store' },
    { id: 'action-0', kind: 'run', text: 'Deploy to staging', operation: { type: 'action.run', actionId: 'deploy', conversationId: RUN } },
  ])
  assert.deepEqual(db.select().from(attachments).all().map((file) => [file.filename, file.notificationId]), [['summary.md', kept!.id], ['shot.png', kept!.id]])
  assert.deepEqual(toasts[0], {
    kind: 'notice', title: 'Extension published', body: 'Sillage is live on the Chrome Web Store.', conversationId: RUN, taskId: 'task', projectId: 'project',
    projectName: 'Nimbus', sourceLabel: 'Store watch', sourceKind: 'schedule',
  })
  assert.deepEqual([pushed[0]!.kind, pushed[0]!.title, pushed[0]!.body, pushed[0]!.url], ['notice', 'Extension published', 'Sillage is live on the Chrome Web Store.', `/notifications/${kept!.id}`], 'The push opens the message itself')
  assert.deepEqual(pushed[0]!.actions, [{ id: 'link-0', text: 'Open the store' }, { id: 'action-0', text: 'Deploy to staging' }])

  const again = await ask(RUN, { title: 'One more thing', body: 'Also…' })
  assert.equal(again.isError, true)
  assert.match(again.result!, /already notified the user in this run \(“Extension published”\)/)
  assert.equal(records().length, 1)
})

test('notify_user: refusals the agent can correct, and nothing sent meanwhile', async (t) => {
  const { ask, records, workspace } = await harness(t)
  await writeFile(join(workspace, 'big.bin'), Buffer.alloc(NOTIFICATION_MAX_ATTACHMENT_BYTES + 1))
  const refused = async (conversationId: string, payload: object, pattern: RegExp) => {
    const result = await ask(conversationId, payload)
    assert.equal(result.isError, true, JSON.stringify(payload))
    assert.match(result.result!, pattern)
  }
  await refused(HUMAN, notice, /only for autonomous sessions/)
  await refused(RUN, { title: 'No body' }, /`body` parameter is required/)
  await refused(RUN, { ...notice, files: ['../secret.txt'] }, /relative to your working directory/)
  await refused(RUN, { ...notice, files: ['.git/config'] }, /\.git/)
  await refused(RUN, { ...notice, files: ['reports'] }, /not a regular file/)
  await refused(RUN, { ...notice, files: ['big.bin'] }, /larger than 10 MB/)
  await refused(RUN, { ...notice, files: ['1', '2', '3', '4', '5', '6'] }, /At most 5 files/)
  await refused(RUN, { ...notice, links: [{ label: 'Run', url: 'javascript:alert(1)' }] }, /https:\/\/ address or a Sillage path/)
  await refused(RUN, { ...notice, links: [{ label: 'Away', url: '//evil.test' }] }, /https:\/\/ address or a Sillage path/)
  await refused(RUN, { ...notice, actions: [{ action: 'drop' }] }, /awaits the user's review/)
  await refused(RUN, { ...notice, actions: [{ action: 'nope' }] }, /no action “nope”/)
  assert.equal(records().length, 0)

  // A Sillage path is a fine link; the run may notify once its call is right.
  assert.equal((await ask(RUN, { ...notice, links: [{ label: 'Board', url: '/p/project/board' }] })).isError, false)
})

test('notify_user: board maintenance reaches the board’s owner', async (t) => {
  const { ask, records } = await harness(t)
  const sent = await ask(BOARD, { title: 'Duplicate closed', body: 'Issue #42 duplicated #12.' })
  assert.equal(sent.isError, false, sent.result ?? '')
  assert.deepEqual([records()[0]!.userId, records()[0]!.sourceType, records()[0]!.sourceId], ['other', 'board', 'project'])
})

test('notice buttons: an approved project action runs in the run’s tree, through the Actions menu’s rule', async (t) => {
  const { ask, records, db, notifications, workspace } = await harness(t)
  await ask(RUN, notice)
  const ran: Array<{ id: string; base: string; conversationId: string | null }> = []
  const actions = { run: async (row: { id: string }, base: string, conversationId: string | null) => { ran.push({ id: row.id, base, conversationId }); return {} as never } } as unknown as ActionRunner
  const app = Fastify()
  app.addHook('preHandler', async (request) => { request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get() })
  registerErrorHandler(app)
  registerNotificationRoutes(app, { db, config: {} as Config }, notifications, new NotificationActions({ db, config: {} as Config }, notifications, { answer: async () => { throw new Error('unused') } }, { runNow: async () => { throw new Error('unused') } }, actions))
  t.after(() => app.close())
  const id = records()[0]!.id

  // Someone revoked the review since: the click is refused and the button stays.
  db.update(projectActions).set({ approvedAt: null }).where(eq(projectActions.id, 'deploy')).run()
  assert.equal((await app.inject({ method: 'POST', url: `/api/notifications/${id}/actions/action-0` })).statusCode, 409)
  db.update(projectActions).set({ approvedAt: Date.now() }).where(eq(projectActions.id, 'deploy')).run()

  const pressed = await app.inject({ method: 'POST', url: `/api/notifications/${id}/actions/action-0` })
  assert.equal(pressed.statusCode, 200, pressed.body)
  assert.equal((pressed.json() as NotificationDto).actionResult?.outcome, 'done')
  assert.deepEqual(ran, [{ id: 'deploy', base: workspace, conversationId: RUN }])
  assert.equal((await app.inject({ method: 'POST', url: `/api/notifications/${id}/actions/link-0` })).statusCode, 200, 'Once acted, every button reads the result')
})

test('a task’s success settles its failure warning, not the notice its run just sent', async (t) => {
  const { ask, records, notifications } = await harness(t)
  await ask(RUN, { title: 'Report ready', body: 'See the file.' })
  notifications.resolve({ type: 'schedule', id: 'task' }, 'scheduleFailed')
  assert.equal(records()[0]!.resolvedAt, null)
})

test('notify_user: a personal task’s run tells its creator, with files from the task’s directory', async (t) => {
  const { db, dir, ask, tools, records, toasts } = await harness(t)
  const folder = join(dir, 'personal-task')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'digest.md'), '# Today\n')
  const now = Date.now()
  db.insert(personalWorkspaces).values({ id: 'ws', userId: 'owner', name: 'Digest', path: folder, createdAt: now }).run()
  db.insert(scheduledTasks).values({
    id: 'personal', projectId: null, workspaceId: 'ws', userId: 'owner', name: 'Digest', agent: 'claude', config: '{}', prompt: 'p',
    cadence: JSON.stringify({ kind: 'interval', minutes: 60 }), executionMode: 'fresh', overlapPolicy: 'skip', maxDurationMinutes: 30,
    enabled: true, createdAt: now, updatedAt: now,
  }).run()
  const run = '22222222-0000-4000-8000-000000000009'
  db.insert(conversations).values({ id: run, projectId: null, workspaceId: 'ws', scheduleId: 'personal', userId: 'owner', title: 'Digest', agent: 'claude', config: '{}', status: 'idle', createdAt: now, updatedAt: now }).run()

  // A personal session's MCP server offers the tool to the run, as in a project.
  assert.ok(tools(run, true).includes('notify_user'))

  // Buttons run project actions: a personal run has none, and is told to use links.
  const refused = await ask(run, { title: 'Digest ready', body: 'Three notes.', actions: [{ action: 'deploy' }] }, null)
  assert.equal(refused.isError, true)
  assert.match(refused.result!, /a personal task belongs to no project/)

  const sent = await ask(run, { title: 'Digest ready', body: 'Three notes.', files: ['digest.md'] }, null)
  assert.equal(sent.isError, false, sent.result ?? '')
  const [kept] = records()
  assert.deepEqual([kept!.userId, kept!.sourceType, kept!.sourceId, kept!.projectId], ['owner', 'schedule', 'personal', null])
  const toast = toasts.at(-1)
  assert.deepEqual(toast?.kind === 'notice' ? [toast.projectId, toast.projectName, toast.taskId] : null, [null, '', 'personal'])
})

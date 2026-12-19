import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { ServerMessage } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'
import type { EventLog } from '../src/events/event-log.js'
import { PresencePort } from '../src/notifications/presence.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { AttachmentStore } from '../src/attachments/store.js'
import type { CloneJobs } from '../src/clone-jobs.js'
import type { TerminalManager } from '../src/terminals/terminal-manager.js'
import type { WebhookService } from '../src/webhooks/service.js'
import { registerClaudeSessionRoutes } from '../src/http/routes/claude-sessions.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import { registerProjectRoutes } from '../src/http/routes/projects.js'
import { registerScheduleRoutes } from '../src/http/routes/schedules.js'
import { registerAutomationRoutes } from '../src/http/routes/automations.js'
import type { AutomationReceiver } from '../src/automations/receiver.js'
import { registerActionRoutes } from '../src/http/routes/actions.js'
import type { ActionRunner } from '../src/actions/actions.js'
import type { TaskScheduler } from '../src/scheduler/task-scheduler.js'
import { registerV1Routes } from '../src/http/v1/index.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import { CLOSE_HANDSHAKE_MS, LIST_ROUTES, registerWebSocketHub } from '../src/ws/hub.js'

async function database(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-ws-hub-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  for (const id of ['owner', 'other']) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  }
  db.insert(projects).values({ id: 'private', name: 'private', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'c1', projectId: 'private', userId: 'owner', title: 'Session', agent: 'claude', config: '{}',
    status: 'running', createdAt: 1, updatedAt: 1,
  }).run()

  return { dir, db, ctx: { db, config: { paths: { data: dir } } as Config } }
}

/** Account comes from a header; real authentication hooks read cookies. */
function authenticate(app: FastifyInstance, db: Awaited<ReturnType<typeof database>>['db']) {
  app.addHook('onRequest', async (request) => {
    const id = request.headers['x-user']
    if (typeof id === 'string') request.user = db.select().from(users).where(eq(users.id, id)).get()
  })
}

function stubSessions(warm: string[] = []) {
  return {
    warmConversationIds: () => warm,
    isWarm: (id: string) => warm.includes(id),
    backgroundCount: () => 2,
    loopCount: () => 0,
    appliedConfig: () => null,
  } as unknown as SessionManager
}

async function hub(t: TestContext, warm: string[] = []) {
  const { db, ctx } = await database(t)
  const sessions = stubSessions(warm)
  const events = new AppEvents()
  const app = Fastify()
  authenticate(app, db)

  // Declared before the hub like `buildApp`: hooks must still apply.
  app.patch('/api/conversations/:id', async (request, reply) =>
    (request.params as { id: string }).id === 'missing' ? reply.code(404).send({}) : { ok: true })
  app.put('/api/conversations/:id/favorite', async () => ({ favorite: true }))
  app.post('/api/conversations/:id/read', async () => ({ lastReadSeq: 1 }))

  await registerWebSocketHub(app, ctx, { log: {} as EventLog, sessions, events, presence: new PresencePort() })
  await app.ready()
  // Terminate both ends abruptly: graceful closure awaits peer replies that
  // `injectWS` simulated streams do not forward, making `ws` wait `CLOSE_HANDSHAKE_MS`.
  t.after(async () => {
    for (const client of app.websocketServer.clients) client.terminate()
    await app.close()
  })

  const connect = async (user: string) => {
    const received: ServerMessage[] = []
    const socket = await app.injectWS('/api/ws', { headers: { 'x-user': user } }, {
      // Before opening: status snapshots arrive immediately on connection.
      onInit: (ws) => ws.on('message', (raw) => received.push(JSON.parse(raw.toString()) as ServerMessage)),
    })
    t.after(() => socket.terminate())
    return received
  }

  return { app, events, connect }
}

/** Messages cross asynchronous streams: wait briefly before concluding. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))
const listsChanged = (messages: ServerMessage[]) => messages.filter((m) => m.t === 'lists-changed').length

test('un changement de liste réussi prévient tous les onglets', async (t) => {
  const { app, connect } = await hub(t)
  const owner = await connect('owner')
  const other = await connect('other')

  await app.inject({ method: 'PATCH', url: '/api/conversations/c1', headers: { 'x-user': 'owner' } })
  await settle()

  assert.equal(listsChanged(owner), 1)
  assert.equal(listsChanged(other), 1)
})

test('un échec ne prévient personne', async (t) => {
  const { app, connect } = await hub(t)
  const owner = await connect('owner')

  await app.inject({ method: 'PATCH', url: '/api/conversations/missing', headers: { 'x-user': 'owner' } })
  await settle()

  assert.equal(listsChanged(owner), 0)
})

test('un signet ne prévient que les onglets de son compte', async (t) => {
  const { app, connect } = await hub(t)
  const owner = await connect('owner')
  const other = await connect('other')

  await app.inject({ method: 'PUT', url: '/api/conversations/c1/favorite', headers: { 'x-user': 'owner' } })
  await settle()

  assert.equal(listsChanged(owner), 1)
  assert.equal(listsChanged(other), 0)
})

test('le curseur de lecture ne fait pas relire la liste', async (t) => {
  const { app, connect } = await hub(t)
  const owner = await connect('owner')

  await app.inject({ method: 'POST', url: '/api/conversations/c1/read', headers: { 'x-user': 'owner' } })
  await settle()

  assert.equal(listsChanged(owner), 0)
})

test('un titre proposé fait relire la liste à qui peut lire le fil', async (t) => {
  const { events, connect } = await hub(t)
  const owner = await connect('owner')
  const other = await connect('other')

  events.title('c1', 'Nouveau titre')
  await settle()

  assert.equal(listsChanged(owner), 1)
  assert.equal(listsChanged(other), 0)
})

test('un socket qui arrive reçoit le statut des sessions vivantes qu’il peut lire', async (t) => {
  const { connect } = await hub(t, ['c1'])
  const owner = await connect('owner')
  const other = await connect('other')
  await settle()

  const status = owner.find((m) => m.t === 'status')
  assert.ok(status && status.t === 'status')
  assert.equal(status.conversationId, 'c1')
  assert.equal(status.background, 2)
  assert.equal(other.some((m) => m.t === 'status'), false)
})

test('une montée en WebSocket refusée avant le hub voit sa connexion fermée par le serveur', async (t) => {
  const { ctx } = await database(t)
  const app = Fastify()
  // Like the origin guard and the session check of `buildApp`: declared before the hub, so
  // the websocket plugin never sees the request they refuse.
  app.addHook('onRequest', async () => {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 })
  })
  await registerWebSocketHub(app, ctx, { log: {} as EventLog, sessions: stubSessions(), events: new AppEvents(), presence: new PresencePort() })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address() as AddressInfo
  const socket = connect(port, '127.0.0.1')
  // The client first: closing the server waits for every connection still open.
  t.after(async () => {
    socket.destroy()
    await app.close()
  })
  let answer = ''
  socket.on('data', (chunk) => (answer += chunk))
  socket.write([
    'GET /api/ws HTTP/1.1', `Host: 127.0.0.1:${port}`, 'Connection: Upgrade', 'Upgrade: websocket',
    'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '', '',
  ].join('\r\n'))

  // This client never lets go by itself: a server that waits for it cannot finish stopping.
  const closed = await Promise.race([once(socket, 'close').then(() => true), delay(2000, false)])
  assert.match(answer, /^HTTP\/1\.1 403 /)
  assert.ok(closed, 'le serveur a gardé la connexion de la montée qu’il a refusée')
})

test('un serveur qui s’arrête n’attend pas le client qui ne répond plus à sa fermeture', async (t) => {
  const { db, ctx } = await database(t)
  const app = Fastify()
  authenticate(app, db)
  await registerWebSocketHub(app, ctx, { log: {} as EventLog, sessions: stubSessions(), events: new AppEvents(), presence: new PresencePort() })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address() as AddressInfo
  // A tab on a laptop gone to sleep, as the server sees it: the connection stays up, the
  // server's frames arrive, nothing ever answers them.
  const socket = connect(port, '127.0.0.1')
  let answer = ''
  socket.on('data', (chunk) => (answer += chunk))
  const gone = once(socket, 'close').then(() => true)
  // After the assertions, so a regression still lets the server finish stopping.
  t.after(async () => {
    socket.destroy()
    await app.close()
  })
  socket.write([
    'GET /api/ws HTTP/1.1', `Host: 127.0.0.1:${port}`, 'Connection: Upgrade', 'Upgrade: websocket',
    'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', 'x-user: owner', '', '',
  ].join('\r\n'))
  for (let i = 0; i < 100 && !answer.startsWith('HTTP/1.1 101'); i++) await delay(20)
  assert.match(answer, /^HTTP\/1\.1 101 /)

  // `ws` waited 30 s for the client's closing frame, past the shutdown's 12 s deadline.
  const started = Date.now()
  const closed = await Promise.race([app.close().then(() => true), delay(CLOSE_HANDSHAKE_MS + 2000, false)])
  assert.ok(closed, 'la fermeture du serveur attend encore le client muet')
  assert.ok(Date.now() - started >= CLOSE_HANDSHAKE_MS - 50, 'le client a eu le temps de répondre')
  assert.ok(await Promise.race([gone, delay(500, false)]), 'le serveur a lâché la connexion')
})

test('chaque route de LIST_ROUTES existe', async (t) => {
  const { ctx } = await database(t)
  const app = Fastify()
  // Collaborators are never invoked; only route registration matters.
  const sessions = stubSessions()
  registerProjectRoutes(app, ctx, { attachments: {} as AttachmentStore, cloneJobs: {} as CloneJobs, terminals: {} as TerminalManager })
  registerConversationRoutes(app, ctx, { log: {} as EventLog, sessions, events: new AppEvents(), registry: {} as AgentRegistry, attachments: {} as AttachmentStore, webhooks: {} as WebhookService })
  registerClaudeSessionRoutes(app, ctx, { log: {} as EventLog, sessions, registry: {} as AgentRegistry })
  registerV1Routes(app, ctx, { log: {} as EventLog, sessions, events: new AppEvents(), registry: {} as AgentRegistry, webhooks: {} as WebhookService }, new LifecycleRegistry(app.log))
  registerScheduleRoutes(app, ctx, { sessions, registry: {} as AgentRegistry, tasks: {} as TaskScheduler, automations: {} as AutomationReceiver })
  registerAutomationRoutes(app, ctx, {} as AutomationReceiver)
  registerActionRoutes(app, ctx, sessions, {} as ActionRunner)
  await app.ready()
  t.after(() => app.close())

  for (const key of Object.keys(LIST_ROUTES)) {
    const [method, url] = key.split(' ') as [string, string]
    assert.ok(app.hasRoute({ method: method as 'GET', url }), `route absente : ${key}`)
  }
})

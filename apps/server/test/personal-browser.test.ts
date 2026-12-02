import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, personalBrowsers, projects, runMigrations, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, type PersonalBrowserStatusDto } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { BrowserManager } from '../src/browser/manager.js'
import { registerBrowserRoutes } from '../src/browser/routes.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerLocalOriginGuard } from '../src/http/local-origin.js'
import { registerServerOriginGuard } from '../src/http/server-origin.js'

const EXTENSION = `chrome-extension://${'a'.repeat(32)}`
const settle = () => new Promise(resolve => setTimeout(resolve, 25))

type Message = Record<string, unknown> & { t?: string; channel?: string; message?: Record<string, unknown> }
async function harness(t: TestContext, profile: 'server' | 'desktop' = 'server') {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-personal-browser-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const [id, isAdmin] of [['admin', true], ['owner', false], ['member', false]] as const) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin, createdAt: 1 }).run()
  }
  db.insert(projects).values({ id: 'project', name: 'Shared', workspacePath: dir, ownerId: 'owner', visibility: 'shared', agentTools: JSON.stringify({ browser: true }), createdAt: 1 }).run()
  for (const userId of ['owner', 'member']) db.insert(conversations).values({
    id: `c-${userId}`, projectId: 'project', userId, title: userId, agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), status: 'idle', createdAt: 1, updatedAt: 1,
  }).run()
  const config = {
    paths: { data: dir }, server: { host: '127.0.0.1', port: 0, publicUrl: '' },
    retention: { autoArchiveDays: 0, autoArchiveSchedule: '0 0 * * *' }, limits: { maxConcurrentSessions: 4 },
  } as unknown as Config
  const browsers = new BrowserManager(db, config)
  const app = Fastify()
  registerErrorHandler(app)
  if (profile === 'desktop') registerLocalOriginGuard(app, { allowed: () => null })
  app.addHook('onRequest', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user']))).get()
  })
  if (profile === 'server') registerServerOriginGuard(app, () => '')
  await app.register(websocket)
  registerBrowserRoutes(app, { db, config }, browsers)
  await app.listen({ host: '127.0.0.1', port: 0 })
  const port = (app.server.address() as { port: number }).port
  const host = `127.0.0.1:${port}`
  t.after(async () => {
    await browsers.shutdown()
    for (const socket of app.websocketServer.clients) socket.terminate()
    await app.close()
    sqlite.close()
    await rm(dir, { recursive: true, force: true })
  })
  const call = async (user: string, method: 'GET' | 'POST' | 'DELETE' | 'OPTIONS', url: string, payload?: object, origin?: string) => {
    const response = await fetch(`http://${host}${url}`, {
      method, headers: { 'x-user': user, ...(origin ? { origin } : {}), ...(payload ? { 'content-type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    })
    const body = await response.text()
    return { statusCode: response.status, body, json: <T,>() => JSON.parse(body) as T }
  }
  const connect = async (url: string) => {
    const received: Message[] = []
    const socket = new WebSocket(`ws://${host}${url}`)
    socket.addEventListener('message', event => received.push(JSON.parse(String(event.data)) as Message))
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')), { once: true })
    })
    t.after(() => socket.close())
    return { socket, received, send: (message: object) => socket.send(JSON.stringify(message)) }
  }
  const pair = async () => {
    const result = await call('owner', 'POST', '/api/conversations/c-owner/personal-browser/pair')
    assert.equal(result.statusCode, 200)
    const { code } = result.json<{ code: string }>()
    const redeemed = await call('', 'POST', '/api/browser-extension/redeem', { code, name: 'My Chrome' }, EXTENSION)
    assert.equal(redeemed.statusCode, 200, redeemed.body)
    return { code, ...redeemed.json<{ token: string }>() }
  }
  return { db, app, browsers, call, connect, pair, host }
}

test('only the conversation owner sees or changes a personal browser; pairing is one-use and stored as a hash', async t => {
  const { db, call, pair } = await harness(t)
  for (const user of ['admin', 'member']) {
    assert.equal((await call(user, 'POST', '/api/conversations/c-owner/personal-browser/pair')).statusCode, 403)
    assert.equal((await call(user, 'DELETE', '/api/conversations/c-owner/personal-browser')).statusCode, 403)
    assert.equal((await call(user, 'POST', '/api/conversations/c-owner/personal-browser/pause', { paused: true })).statusCode, 403)
  }
  const { code, token } = await pair()
  const stored = db.select().from(personalBrowsers).get()!
  assert.notEqual(stored.tokenHash, token)
  assert.equal(stored.tokenHash.length, 64)
  assert.equal((await call('', 'POST', '/api/browser-extension/redeem', { code, name: 'Replay' }, EXTENSION)).statusCode, 401)
  const ownerState = (await call('owner', 'GET', '/api/conversations/c-owner/personal-browser')).json<PersonalBrowserStatusDto>()
  assert.equal(ownerState.browser?.name, 'My Chrome')
  assert.equal(ownerState.browser?.connected, false)
  for (const user of ['admin', 'member']) {
    const state = (await call(user, 'GET', '/api/conversations/c-owner/personal-browser')).json<PersonalBrowserStatusDto>()
    assert.equal(state.eligible, false)
    assert.equal(state.browser, null)
  }
  assert.equal((await call('owner', 'DELETE', '/api/conversations/c-owner/personal-browser')).statusCode, 204)
  assert.equal(db.select().from(personalBrowsers).all().length, 0)
})

test('relay routes one CDP client, drops stale responses, pauses immediately and never falls back while disconnected', async t => {
  const { browsers, connect, pair, call } = await harness(t)
  const { token } = await pair()
  const device = await connect('/api/browser-extension/connect')
  device.send({ t: 'hello', token })
  await settle()
  assert.equal(device.received[0]?.t, 'session')
  device.send({ t: 'state', paused: true, tabs: [] })
  device.send({ t: 'state', paused: false, tabs: [{ targetId: 'tab-7', title: 'Private page', url: 'https://example.test/account' }] })
  await settle()
  const agentUrl = `/api/browser-cdp/c-owner?token=${browsers.tokenFor('c-owner')}`
  const agent = await connect(agentUrl)
  await settle()
  const reset = device.received.find(message => message.t === 'reset' && message.channel)
  assert.ok(reset?.channel)
  const competing = await connect(agentUrl)
  await settle()
  assert.notEqual(competing.socket.readyState, competing.socket.OPEN, 'two agents cannot drive the same personal tab')
  agent.send({ id: 1, method: 'Browser.getVersion' })
  await settle()
  const command = device.received.find(message => message.t === 'cdp')!
  assert.deepEqual(command.message, { id: 1, method: 'Browser.getVersion' })
  device.send({ t: 'cdp', channel: 'stale', message: { id: 1, result: { product: 'wrong' } } })
  device.send({ t: 'cdp', channel: reset.channel, message: { id: 1, result: { product: 'Chrome/151' } } })
  await settle()
  assert.deepEqual(agent.received, [{ id: 1, result: { product: 'Chrome/151' } }])
  assert.equal((await call('owner', 'POST', '/api/conversations/c-owner/personal-browser/pause', { paused: true })).statusCode, 204)
  await settle()
  assert.notEqual(agent.socket.readyState, agent.socket.OPEN)
  device.socket.close()
  await settle()
  assert.equal(browsers.personal.hasBinding('c-owner'), true)
  const state = (await call('owner', 'GET', '/api/conversations/c-owner/personal-browser')).json<PersonalBrowserStatusDto>()
  assert.equal(state.browser?.connected, false)
  const offline = await connect(agentUrl)
  await settle()
  assert.notEqual(offline.socket.readyState, offline.socket.OPEN)
  assert.deepEqual(await browsers.list(), [], 'offline personal access must not launch a server browser')
})

for (const profile of ['server', 'desktop'] as const) test(`${profile}: extension origins apply only to token transport and keep host checks`, async t => {
  const { call, app } = await harness(t, profile)
  const pair = await call('owner', 'POST', '/api/conversations/c-owner/personal-browser/pair')
  assert.equal(pair.statusCode, 200)
  const { code } = pair.json<{ code: string }>()
  const result = await call('', 'POST', '/api/browser-extension/redeem', { code, name: 'Chrome' }, EXTENSION)
  assert.equal(result.statusCode, 200, result.body)
  assert.equal((await call('owner', 'POST', '/api/conversations/c-owner/personal-browser/pair', {}, EXTENSION)).statusCode, 403)
  assert.equal((await call('', 'POST', '/api/browser-extension/redeem', { code, name: 'Chrome' }, 'https://evil.test')).statusCode, 403)
  const malformed = await app.inject({ method: 'POST', url: '/api/browser-extension/redeem', headers: { host: profile === 'desktop' ? 'evil.test' : 'wrong/host', origin: EXTENSION }, payload: { code, name: 'Chrome' } })
  assert.equal(malformed.statusCode, 403)
  const preflight = await call('', 'OPTIONS', '/api/browser-extension/redeem', undefined, EXTENSION)
  assert.equal(preflight.statusCode, 204)
})


test('new pairing invalidates old codes and a code cannot outlive its five-minute window', async t => {
  const { browsers } = await harness(t)
  const first = browsers.personal.createPairing('c-owner', 'owner')
  const second = browsers.personal.createPairing('c-owner', 'owner')
  await assert.rejects(browsers.personal.redeem(first.code, 'Chrome'), /invalid or expired/)
  const clock = t.mock.method(Date, 'now', () => second.expiresAt)
  await assert.rejects(browsers.personal.redeem(second.code, 'Chrome'), /invalid or expired/)
  clock.mock.restore()
  assert.equal(browsers.personal.hasBinding('c-owner'), false)
})

test('replacement revokes the old token and closes its socket; new owner remains paused until acknowledgement', async t => {
  const { browsers, connect, pair, call } = await harness(t)
  const first = await pair()
  const device = await connect('/api/browser-extension/connect')
  device.send({ t: 'hello', token: first.token })
  device.send({ t: 'state', paused: false, tabs: [{ targetId: '1', url: 'https://example.test', title: 'Page' }] })
  await settle()
  assert.equal(browsers.personal.status('c-owner', 'owner').browser?.paused, true, 'a stale pre-pause state cannot resume control')
  const second = await pair()
  await settle()
  assert.notEqual(device.socket.readyState, device.socket.OPEN)
  const stale = await connect('/api/browser-extension/connect')
  stale.send({ t: 'hello', token: first.token })
  await settle()
  assert.notEqual(stale.socket.readyState, stale.socket.OPEN)
  const current = await connect('/api/browser-extension/connect')
  current.send({ t: 'hello', token: second.token })
  current.send({ t: 'state', paused: true, tabs: [] })
  await settle()
  assert.equal(browsers.personal.status('c-owner', 'owner').browser?.connected, true)
  assert.equal((await call('owner', 'DELETE', '/api/conversations/c-owner/personal-browser')).statusCode, 204)
  await settle()
  assert.ok(current.received.some(message => message.t === 'revoke'))
  assert.notEqual(current.socket.readyState, current.socket.OPEN)
})

test('a registered browser belongs to an account; its tab indicator and local switch fence each agent claim', async t => {
  const { db, call, browsers, connect } = await harness(t)
  const projectTools = JSON.stringify({ browser: false, personalBrowser: true })
  const enable = () => db.update(projects).set({ visibility: 'private', agentTools: projectTools }).where(eq(projects.id, 'project')).run()
  const wait = async (condition: () => boolean) => {
    for (let i = 0; i < 80; i++) { if (condition()) return; await settle() }
    assert.fail('Timed out waiting for device state')
  }
  async function enroll(owner: string, name: string) {
    const pair = await call(owner, 'POST', '/api/me/browser-devices/pair')
    assert.equal(pair.statusCode, 200)
    const { code } = pair.json<{ code: string }>()
    const redeem = (code: string) => call('', 'POST', '/api/browser-extension/devices/redeem', { code, name }, EXTENSION)
    const registered = await redeem(code)
    assert.equal(registered.statusCode, 200)
    assert.equal((await redeem(code)).statusCode, 401)
    const { deviceId, token } = registered.json<{ deviceId: string; token: string }>()
    const peer = await connect('/api/browser-extension/devices/connect')
    peer.send({ t: 'hello', token })
    await wait(() => peer.received.some(m => m.t === 'device'))
    return { ...peer, deviceId }
  }
  const mac = await enroll('owner', 'Mac')
  const pc = await enroll('owner', 'PC')
  const other = await enroll('member', 'Other account')
  const inventory = { t: 'inventory', available: true, tabs: [{ targetId: 'tab-2', title: 'Docs', url: 'https://docs.example/page?secret=hidden' }] }
  for (const device of [mac, pc, other]) device.send(inventory)
  await wait(() => browsers.devices.list('owner').every(d => d.available))
  // Shared conversation transcripts must not reveal titles, including through an ownership override.
  db.update(projects).set({ agentTools: projectTools }).where(eq(projects.id, 'project')).run()
  assert.throws(() => browsers.devices.listTabs('c-owner'))
  enable()
  const { devices } = browsers.devices.listTabs('c-owner')
  assert.deepEqual(devices.map(d => d.name).sort(), ['Mac', 'PC'])
  assert.deepEqual(devices[0]?.tabs[0], { targetId: 'tab-2', title: 'Docs', url: 'https://docs.example' })
  await assert.rejects(browsers.devices.claim('c-owner', other.deviceId, 'tab-2'))
  assert.equal((await call('admin', 'DELETE', '/api/me/browser-devices/' + mac.deviceId)).statusCode, 404)
  assert.equal((await call('member', 'GET', '/api/me/browser-devices')).json<{ devices: unknown[] }>().devices.length, 1)
  const claim = browsers.devices.claim('c-owner', mac.deviceId, 'tab-2')
  await wait(() => mac.received.some(m => m.t === 'claim'))
  const claimId = mac.received.find(m => m.t === 'claim')!.claimId
  assert.equal(browsers.devices.destination('c-owner', 'owner')?.active, false)
  mac.send({ t: 'claimed', claimId, ok: true })
  await claim
  assert.equal(browsers.devices.destination('c-owner', 'owner')?.active, true)
  assert.equal(browsers.devices.destination('c-owner', 'member'), undefined)
  const endpoint = '/api/browser-cdp/c-owner?token=' + browsers.tokenFor('c-owner')
  const agent = await connect(endpoint)
  await wait(() => mac.received.some(m => m.t === 'reset' && m.channel))
  const channel = mac.received.find(m => m.t === 'reset' && m.channel)!.channel
  agent.send({ id: 1, method: 'Target.getTargets' })
  await wait(() => mac.received.some(m => m.t === 'cdp' && m.channel === channel && m.claimId === claimId))
  mac.send({ t: 'cdp', claimId: 'stale', channel, message: { id: 1, result: { private: true } } })
  mac.send({ t: 'cdp', claimId, channel, message: { id: 2, result: {} } })
  await wait(() => agent.received.some(m => m.id === 2))
  assert.ok(!agent.received.some(m => m.id === 1))
  mac.send({ t: 'inventory', available: false, tabs: [] })
  await wait(() => agent.socket.readyState === WebSocket.CLOSED)
  assert.deepEqual(browsers.devices.listTabs('c-owner').devices.map(d => d.name), ['PC'])
  assert.equal(browsers.devices.hasDestination('c-owner'), true)
  const stale = await connect(endpoint)
  await wait(() => stale.socket.readyState === WebSocket.CLOSED)
  const next = browsers.devices.claim('c-owner', pc.deviceId, 'tab-2')
  await wait(() => pc.received.some(m => m.t === 'claim'))
  const nextId = pc.received.find(m => m.t === 'claim')!.claimId
  pc.send({ t: 'claimed', claimId: nextId, ok: true })
  await next
  const another = await connect(endpoint)
  await wait(() => pc.received.some(m => m.t === 'reset' && m.channel))
  db.update(projects).set({ agentTools: '{}' }).where(eq(projects.id, 'project')).run()
  assert.throws(() => browsers.devices.listTabs('c-owner'))
  another.send({ id: 3, method: 'Target.getTargets' })
  await wait(() => another.socket.readyState === WebSocket.CLOSED)
  assert.ok(!pc.received.some(m => m.t === 'cdp' && m.message?.id === 3))
  const destinationPath = '/api/conversations/c-owner/browser-device-destination'
  assert.deepEqual(browsers.devices.destination('c-owner', 'owner'), { deviceName: null, title: null, active: false })
  assert.equal((await call('admin', 'DELETE', destinationPath)).statusCode, 403)
  assert.equal((await call('owner', 'DELETE', destinationPath)).statusCode, 204)
  assert.equal(browsers.devices.hasDestination('c-owner'), false)
  assert.equal(browsers.devices.list('owner').length, 2)
  assert.equal((await call('owner', 'DELETE', '/api/me/browser-devices/' + mac.deviceId)).statusCode, 204)
  await wait(() => mac.socket.readyState === WebSocket.CLOSED)
})

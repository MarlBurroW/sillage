import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { openDatabase, runMigrations, users } from '@sillage/db'
import {
  USER_BROWSER_AGENT_PREFIX,
  USER_BROWSER_MCP_SERVER_NAME,
  USER_BROWSER_EXTENSION_ID,
  USER_BROWSER_EXTENSION_PATH,
  USER_BROWSER_PROOF_LABELS,
  USER_BROWSER_PROTOCOL_VERSION,
} from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { DbDeviceStore, EnrollmentTickets, MemoryDeviceStore, TICKET_TTL_MS } from '../src/user-browser/devices.js'
import { createUserBrowserHub, userBrowserMcpServer, userBrowserNote } from '../src/user-browser/service.js'
import { pageEngine } from '../src/user-browser/engine.js'
import { CLOSE, UserBrowserHub } from '../src/user-browser/hub.js'

const extension = fileURLToPath(new URL('../../browser-extension/', import.meta.url))

test('the manifest key pins the extension ID the daemon accepts', async () => {
  const manifest = JSON.parse(await readFile(join(extension, 'static/manifest.json'), 'utf8')) as { key: string }
  const digest = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32)
  const id = [...digest].map((char) => String.fromCharCode(97 + parseInt(char, 16))).join('')
  assert.equal(id, USER_BROWSER_EXTENSION_ID)
})

test('the extension copy of the wire contract agrees with the protocol package', async () => {
  const source = await readFile(join(extension, 'src/protocol.ts'), 'utf8')
  assert.match(source, new RegExp(`PROTOCOL_VERSION = ${USER_BROWSER_PROTOCOL_VERSION}\\b`))
  assert.ok(source.includes(`EXTENSION_PATH = '${USER_BROWSER_EXTENSION_PATH}'`))
  assert.ok(source.includes(`extension: '${USER_BROWSER_PROOF_LABELS.extension}'`))
  assert.ok(source.includes(`daemon: '${USER_BROWSER_PROOF_LABELS.daemon}'`))
})

test('enrollment tickets work once and expire', () => {
  const tickets = new EnrollmentTickets()
  const ticket = tickets.issue('alex', 1000)
  assert.equal(tickets.consume(ticket, 2000), 'alex')
  assert.equal(tickets.consume(ticket, 2000), null)
  const late = tickets.issue('alex', 1000)
  assert.equal(tickets.consume(late, 1000 + TICKET_TTL_MS), null)
})

/** Just enough of a `ws` socket for the handshake. */
class FakeSocket extends EventEmitter {
  readonly OPEN = 1
  readyState = 1
  sent: Record<string, unknown>[] = []
  closed: { code: number; reason: string } | null = null
  send(text: string): void {
    this.sent.push(JSON.parse(text))
  }
  close(code: number, reason: string): void {
    this.closed = { code, reason }
    this.readyState = 3
    this.emit('close')
  }
  receive(message: object): void {
    this.emit('message', Buffer.from(JSON.stringify(message)))
  }
}

function setup() {
  const devices = new MemoryDeviceStore()
  const tickets = new EnrollmentTickets()
  const hub = new UserBrowserHub(devices, tickets, (id) => (id === 'conv' ? { userId: 'alex', title: 'Fix login', agent: 'claude' } : id === 'theirs' ? { userId: 'sam', title: 'Other', agent: 'codex' } : null), randomBytes(32))
  return { devices, tickets, hub }
}

const sign = (secret: string, message: string) => createHmac('sha256', Buffer.from(secret, 'hex')).update(message).digest('hex')

test('a ticket enrolls a device, which then completes the mutual proof', () => {
  const { tickets, hub } = setup()
  const enrolling = new FakeSocket()
  hub.acceptExtension(enrolling as never)
  enrolling.receive({ event: 'enroll', params: { protocol: USER_BROWSER_PROTOCOL_VERSION, ticket: tickets.issue('alex'), label: 'Chrome · macOS', userAgent: 'UA Chrome/159.0', version: '0.1.0', enabled: false } })
  const enrolled = enrolling.sent.find((message) => message.event === 'enrolled') as { params: { deviceId: string; secret: string } }
  assert.ok(enrolled)

  const socket = new FakeSocket()
  hub.acceptExtension(socket as never)
  const challenge = socket.sent[0] as { event: string; params: { nonce: string } }
  assert.equal(challenge.event, 'challenge')
  socket.receive({
    event: 'hello',
    params: {
      protocol: USER_BROWSER_PROTOCOL_VERSION,
      deviceId: enrolled.params.deviceId,
      nonce: 'n'.repeat(32),
      proof: sign(enrolled.params.secret, USER_BROWSER_PROOF_LABELS.extension + challenge.params.nonce),
      version: '0.1.0',
      enabled: true,
      userAgent: 'UA Chrome/159.0',
    },
  })
  const welcome = socket.sent.find((message) => message.event === 'welcome') as { params: { proof: string } }
  assert.equal(welcome.params.proof, sign(enrolled.params.secret, USER_BROWSER_PROOF_LABELS.daemon + 'n'.repeat(32)))
  assert.equal(socket.closed, null)
  assert.deepEqual(hub.browsers('alex').map((browser) => browser.label), ['Chrome · macOS'])
  // Personal: another account's conversation never reaches this browser.
  assert.throws(() => hub.browserFor('theirs'), /not connected/)
})

test('a wrong proof, a spent ticket or an old protocol is refused', () => {
  const { devices, tickets, hub } = setup()
  const device = devices.create('alex', 'Chrome')
  const wrong = new FakeSocket()
  hub.acceptExtension(wrong as never)
  wrong.receive({ event: 'hello', params: { protocol: USER_BROWSER_PROTOCOL_VERSION, deviceId: device.id, nonce: 'n'.repeat(32), proof: 'f'.repeat(64), version: '0', enabled: true, userAgent: '' } })
  assert.equal(wrong.closed?.code, CLOSE.unauthorized)

  const ticket = tickets.issue('alex')
  tickets.consume(ticket)
  const spent = new FakeSocket()
  hub.acceptExtension(spent as never)
  spent.receive({ event: 'enroll', params: { protocol: USER_BROWSER_PROTOCOL_VERSION, ticket, label: 'x', userAgent: '', version: '0', enabled: false } })
  assert.equal(spent.closed?.code, CLOSE.unauthorized)

  const old = new FakeSocket()
  hub.acceptExtension(old as never)
  old.receive({ event: 'hello', params: { protocol: USER_BROWSER_PROTOCOL_VERSION + 1, deviceId: device.id, nonce: 'n'.repeat(32), proof: 'f'.repeat(64), version: '9', enabled: true, userAgent: '' } })
  assert.equal(old.closed?.code, CLOSE.outdated)
})

test('new tabs go to the browser whose switch was turned on last', async () => {
  const { devices, hub } = setup()
  const connect = (label: string) => {
    const device = devices.create('alex', label)
    const socket = new FakeSocket()
    hub.acceptExtension(socket as never)
    const { nonce } = (socket.sent[0] as { params: { nonce: string } }).params
    socket.receive({
      event: 'hello',
      params: { protocol: USER_BROWSER_PROTOCOL_VERSION, deviceId: device.id, nonce: 'n'.repeat(32), proof: sign(device.secret, USER_BROWSER_PROOF_LABELS.extension + nonce), version: '0.1.0', enabled: true, userAgent: '' },
    })
    return socket
  }
  const mac = connect('Chrome · macOS')
  await new Promise((resolve) => setTimeout(resolve, 5))
  connect('Chrome · Windows')
  assert.equal(hub.browserFor('conv').label, 'Chrome · Windows')
  // Turning the Mac's switch off then on again makes it the freshest.
  mac.receive({ event: 'state', params: { enabled: false } })
  await new Promise((resolve) => setTimeout(resolve, 5))
  mac.receive({ event: 'state', params: { enabled: true } })
  assert.equal(hub.browserFor('conv').label, 'Chrome · macOS')
})

test('the page engine wraps Playwright\'s injected script under a stable version', () => {
  const engine = pageEngine()
  assert.match(engine.version, /^[0-9a-f]{16}$/)
  assert.equal(pageEngine().version, engine.version)
  assert.ok(engine.code.includes('module.exports.InjectedScript()'))
  assert.ok(engine.code.includes('createEngine(__sillageInjected'))
})

test('the browser tools server posts to the path the daemon serves', async () => {
  const source = await readFile(fileURLToPath(new URL('../src/mcp/user-browser-mcp.mjs', import.meta.url)), 'utf8')
  assert.ok(source.includes(`const AGENT_PREFIX = '${USER_BROWSER_AGENT_PREFIX}'`))
})

test('linked browsers live in the database; sessions get the tools server with their own token', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-user-browser-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  // Applies 0084-0087 in order: the first extension's tables, then their replacement.
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values([
    { id: 'alex', username: 'alex', displayName: 'Alex', passwordHash: '', createdAt: 1 },
    { id: 'sam', username: 'sam', displayName: 'Sam', passwordHash: '', createdAt: 1 },
  ]).run()
  const config = { paths: { data: dir }, server: { host: '0.0.0.0', port: 7400 } } as unknown as Config
  const hub = createUserBrowserHub(db, config)

  assert.equal(hub.hasDevices('alex'), false)
  const device = new DbDeviceStore(db).create('alex', 'Chrome · macOS')
  assert.equal(hub.hasDevices('alex'), true)
  assert.deepEqual(hub.devicesOf('alex').map(({ label, online }) => ({ label, online })), [{ label: 'Chrome · macOS', online: false }])
  assert.equal(new DbDeviceStore(db).get(device.id)?.secret, device.secret, 'the handshake key is readable back')
  assert.equal(hub.revoke('sam', device.id), false, 'another account cannot unlink it')
  assert.equal(hub.revoke('alex', device.id), true)
  assert.equal(hub.hasDevices('alex'), false)

  const server = userBrowserMcpServer(config, hub, 'c1')
  assert.equal(server.name, USER_BROWSER_MCP_SERVER_NAME)
  assert.ok(server.transport.type === 'stdio' && server.transport.args[0]?.endsWith('user-browser-mcp.mjs'))
  const env = server.transport.type === 'stdio' ? server.transport.env : {}
  // A wildcard listener is reached on loopback.
  assert.equal(env.SILLAGE_USER_BROWSER_URL, 'http://127.0.0.1:7400')
  assert.equal(env.SILLAGE_USER_BROWSER_CONVERSATION, 'c1')
  assert.equal(hub.verify('c1', env.SILLAGE_USER_BROWSER_TOKEN ?? ''), true)
  assert.equal(hub.verify('c2', env.SILLAGE_USER_BROWSER_TOKEN ?? ''), false, 'a token opens one conversation only')
  // Stable across daemon restarts: the key lives in the data directory.
  assert.equal(createUserBrowserHub(db, config).tokenFor('c1'), hub.tokenFor('c1'))

  assert.equal(userBrowserNote('off'), null)
  assert.match(userBrowserNote('offer') ?? '', /offer_user_browser/)
  assert.match(userBrowserNote('tools') ?? '', /user-browser/)
})

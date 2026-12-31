import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, openDatabase, runMigrations, users } from '@sillage/db'
import {
  DEFAULT_USER_BROWSER_THEME,
  USER_BROWSER_AGENT_PREFIX,
  USER_BROWSER_MCP_SERVER_NAME,
  USER_BROWSER_EXTENSION_ID,
  USER_BROWSER_LEGACY_EXTENSION_ID,
  USER_BROWSER_EXTENSION_PATH,
  USER_BROWSER_LINK_BROWSER_PATH,
  USER_BROWSER_PROOF_LABELS,
  USER_BROWSER_PROTOCOL_VERSION,
  type UserBrowserMethod,
  type UserBrowserOwner,
  type UserBrowserReleaseReason,
  type UserBrowserRequests,
  type UserBrowserTab,
  type UserBrowserTheme,
} from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { DbDeviceStore, EnrollmentTickets, MemoryDeviceStore, TICKET_TTL_MS } from '../src/user-browser/devices.js'
import { createUserBrowserHub, userBrowserMcpServer, userBrowserNote } from '../src/user-browser/service.js'
import { composeEngine } from '../../browser-extension/scripts/engine.mjs'
import { profilesOf, sameLink, withLink } from '../../browser-extension/src/profiles.js'
import {
  EXTENSION_PATH,
  PROOF_LABELS,
  PROTOCOL_VERSION,
  type Owner,
  type ReleaseReason,
  type Request,
  type TabInfo,
  type Theme,
} from '../../browser-extension/src/protocol.js'
import { CLOSE, UserBrowserHub } from '../src/user-browser/hub.js'
import { isExtensionHandshake } from '../src/http/extension-origin.js'
import { userBrowserTheme } from '../src/user-browser/theme.js'
import { callUserBrowserTool } from '../src/user-browser/tools.js'
import { writeFeatures } from '../src/settings/user-settings.js'

const extension = fileURLToPath(new URL('../../browser-extension/', import.meta.url))

test('the manifest key pins the extension ID the daemon accepts', async () => {
  const manifest = JSON.parse(await readFile(join(extension, 'static/manifest.json'), 'utf8')) as { key: string }
  const digest = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32)
  const id = [...digest].map((char) => String.fromCharCode(97 + parseInt(char, 16))).join('')
  assert.equal(id, USER_BROWSER_EXTENSION_ID)
})

test('the socket lets in the store extension, and the one before it so it hears it is too old', () => {
  const upgrade = (origin?: string) => ({ method: 'GET', url: `${USER_BROWSER_EXTENSION_PATH}?attempt=1`, headers: origin ? { origin } : {} }) as never
  assert.equal(isExtensionHandshake(upgrade(`chrome-extension://${USER_BROWSER_EXTENSION_ID}`)), true)
  assert.equal(isExtensionHandshake(upgrade(`chrome-extension://${USER_BROWSER_LEGACY_EXTENSION_ID}`)), true)
  assert.equal(isExtensionHandshake(upgrade(`chrome-extension://${'a'.repeat(32)}`)), false)
  assert.equal(isExtensionHandshake(upgrade('https://site.example')), false)
  assert.equal(isExtensionHandshake(upgrade()), false)
})

/**
 * The extension compiles without a bundler, so `src/protocol.ts` copies the wire types by hand.
 * These aliases hold the copy to the protocol package when `pnpm typecheck` compiles the tests:
 * one turns `false`, and fails, as soon as a field, a method or a reason drifts. Mutual
 * assignability, the `agent-config.ts` pattern, lets an optional field on one side only through,
 * so `Same` compares the keys as well.
 */
type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Same<A, B> = Exactly<A, B> extends true ? Exactly<keyof A, keyof B> : false
type AssertTrue<T extends true> = T
/** One property per method, so a failure names the method whose parameters drifted. */
type AssertAllTrue<T extends Record<string, true>> = T

type DaemonRequest = { [M in UserBrowserMethod]: { id: number; method: M; params: UserBrowserRequests[M]['params'] } }[UserBrowserMethod]
type ExtensionParams<M> = Extract<Request, { method: M }>['params']

export type ExtensionMethodsMatch = AssertTrue<Exactly<Request['method'], UserBrowserMethod>>
export type ExtensionRequestsMatch = AssertTrue<Exactly<Request, DaemonRequest>>
export type ExtensionParamsMatch = AssertAllTrue<{ [M in UserBrowserMethod]: Same<ExtensionParams<M>, UserBrowserRequests[M]['params']> }>
export type ExtensionOwnerMatches = AssertTrue<Same<Owner, UserBrowserOwner>>
export type ExtensionTabMatches = AssertTrue<Same<TabInfo, UserBrowserTab>>
export type ExtensionThemeMatches = AssertTrue<Same<Theme, UserBrowserTheme>>
export type ExtensionReleaseReasonMatches = AssertTrue<Exactly<ReleaseReason, UserBrowserReleaseReason>>

test('the extension copy of the wire contract agrees with the protocol package', () => {
  assert.equal(PROTOCOL_VERSION, USER_BROWSER_PROTOCOL_VERSION)
  assert.equal(EXTENSION_PATH, USER_BROWSER_EXTENSION_PATH)
  assert.deepEqual(PROOF_LABELS, USER_BROWSER_PROOF_LABELS)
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

/** What a current extension announces: its engine's actions, and `evaluate` through the debugger. */
const ACTIONS = [...composeEngine().actions, 'evaluate']

type Answers = Record<string, (params: Record<string, unknown>) => unknown>
/** An answer that makes the fake extension refuse, as it does with the switch off. */
const refuse = (code: string) => ({ refuse: code })

/** A linked extension that completes the handshake and answers the daemon's requests from `answers`. */
function connectBrowser(hub: UserBrowserHub, device: { id: string; secret: string }, answers: Answers, enabled = true, version = '0.4.0', actions = ACTIONS): FakeSocket {
  const socket = new FakeSocket()
  const record = socket.send.bind(socket)
  socket.send = (text: string) => {
    record(text)
    const message = JSON.parse(text) as { id?: number; method?: string; params?: Record<string, unknown> }
    if (typeof message.id !== 'number' || !message.method) return
    const out = (answers[message.method] ?? (() => ({})))(message.params ?? {})
    const reply = out && typeof out === 'object' && 'refuse' in out
      ? { id: message.id, error: { code: String(out.refuse), message: String(out.refuse) } }
      : { id: message.id, result: out }
    setImmediate(() => socket.receive(reply))
  }
  hub.acceptExtension(socket as never)
  const { nonce } = (socket.sent[0] as { params: { nonce: string } }).params
  socket.receive({
    event: 'hello',
    params: { protocol: USER_BROWSER_PROTOCOL_VERSION, deviceId: device.id, nonce: 'n'.repeat(32), proof: sign(device.secret, USER_BROWSER_PROOF_LABELS.extension + nonce), version, enabled, userAgent: '', actions },
  })
  return socket
}

const tab = (tabId: number, title: string, heldBy: string | null = null) => ({ tabId, windowId: 1, title, url: `https://${title}.test/`, active: true, heldBy, openedByAgent: false })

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

test('a wrong proof, a spent ticket or another protocol is refused', () => {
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

  // The proof comes first: only a known extension learns that it speaks another protocol.
  const other = new FakeSocket()
  hub.acceptExtension(other as never)
  const { nonce } = (other.sent[0] as { params: { nonce: string } }).params
  other.receive({ event: 'hello', params: { protocol: USER_BROWSER_PROTOCOL_VERSION + 1, deviceId: device.id, nonce: 'n'.repeat(32), proof: sign(device.secret, USER_BROWSER_PROOF_LABELS.extension + nonce), version: '9', enabled: true, userAgent: '' } })
  assert.equal(other.closed?.code, CLOSE.outdated)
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

test('browsers get distinct names, and a rename reaches agents and the extension', () => {
  const { devices, tickets, hub } = setup()
  const enroll = () => {
    const socket = new FakeSocket()
    hub.acceptExtension(socket as never)
    socket.receive({ event: 'enroll', params: { protocol: USER_BROWSER_PROTOCOL_VERSION, ticket: tickets.issue('alex'), label: 'Chrome · macOS', userAgent: '', version: '0.4.0', enabled: false } })
    return (socket.sent.find((message) => message.event === 'enrolled') as { params: { deviceId: string; secret: string } }).params
  }
  const first = enroll()
  const second = enroll()
  assert.deepEqual(devices.list('alex').map((device) => device.label), ['Chrome · macOS', 'Chrome · macOS 2'])

  const socket = connectBrowser(hub, { id: second.deviceId, secret: second.secret }, {})
  const welcome = socket.sent.find((message) => message.event === 'welcome') as { params: { label: string } }
  assert.equal(welcome.params.label, 'Chrome · macOS 2', 'the popup learns its name on connection')
  assert.equal(hub.rename('alex', second.deviceId, 'PC fixe'), 'renamed')
  assert.deepEqual(socket.sent.find((message) => message.method === 'device.label')?.params, { label: 'PC fixe' })
  assert.equal(hub.browserFor('conv', ' pc FIXE ').label, 'PC fixe', 'agents name browsers loosely')

  assert.equal(hub.rename('alex', first.deviceId, 'pc fixe'), 'taken')
  assert.equal(hub.rename('sam', first.deviceId, 'Mine'), 'not_found', 'another account cannot rename it')
  assert.throws(() => hub.browserFor('conv', 'Laptop'), /Their browsers: "Chrome · macOS", "PC fixe"/)
  assert.throws(() => hub.browserFor('conv', 'chrome · macos'), /"Chrome · macOS" is not connected/)
})

test('the extension takes the account\'s look, on connection and when it changes', () => {
  assert.deepEqual(userBrowserTheme(null), DEFAULT_USER_BROWSER_THEME, 'an account that chose nothing looks like Sillage')
  assert.deepEqual(userBrowserTheme({ theme: 'dark-contrast', syntax: null, values: { hue: 230, tint: 9 } }), { mode: 'dark', hue: 230, tint: 2.5 })
  assert.equal(userBrowserTheme({ theme: 'light', syntax: null, values: {} }).mode, 'light')

  let alex: UserBrowserTheme = { mode: 'light', hue: 140, tint: 0.5 }
  const devices = new MemoryDeviceStore()
  const hub = new UserBrowserHub(devices, new EnrollmentTickets(), () => null, randomBytes(32), { themeOf: (userId) => (userId === 'alex' ? alex : DEFAULT_USER_BROWSER_THEME) })
  const mine = connectBrowser(hub, devices.create('alex', 'MacBook'), {})
  const theirs = connectBrowser(hub, devices.create('sam', 'PC'), {})
  assert.deepEqual((mine.sent.find((message) => message.event === 'welcome') as { params: { theme: unknown } }).params.theme, alex)
  alex = { mode: 'dark', hue: 20, tint: 0.25 }
  hub.themeChanged('alex')
  assert.deepEqual(mine.sent.find((message) => message.method === 'device.theme')?.params, alex)
  assert.equal(theirs.sent.some((message) => message.method === 'device.theme'), false, 'another account\'s browser keeps its look')
})

test('Sillage names no newer extension: the Chrome Web Store keeps it up to date', async () => {
  const devices = new MemoryDeviceStore()
  const hub = new UserBrowserHub(devices, new EnrollmentTickets(), (id) => (id === 'conv' ? { userId: 'alex', title: 'Fix login', agent: 'claude' } : null), randomBytes(32))
  const old = devices.create('alex', 'MacBook')
  const fresh = devices.create('alex', 'PC')
  const socket = connectBrowser(hub, old, { 'tabs.list': () => ({ tabs: [] }) })
  connectBrowser(hub, fresh, { 'tabs.list': () => ({ tabs: [] }) }, true, '0.10.0')
  const welcome = socket.sent.find((message) => message.event === 'welcome') as { params: Record<string, unknown> }
  assert.equal('latest' in welcome.params, false, 'a 0.7.0 popup would offer a download Sillage no longer serves')
  assert.deepEqual(hub.devicesOf('alex').map(({ label, outdated }) => ({ label, outdated })), [{ label: 'MacBook', outdated: false }, { label: 'PC', outdated: false }])
  const list = await callUserBrowserTool(hub, 'conv', 'browser_tabs', { action: 'list' })
  assert.doesNotMatch(list.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'), /older than this Sillage/)
})

test('agents see each browser by name and act in the one they name', async () => {
  const { devices, hub } = setup()
  const mac = devices.create('alex', 'MacBook')
  const pc = devices.create('alex', 'PC')
  devices.create('alex', 'Mac mini')
  const snapshot = (params: Record<string, unknown>) => (params.name === 'snapshot' ? { value: { url: 'https://mail.test/', title: 'mail', yaml: '- document' } } : { value: true })
  connectBrowser(hub, mac, { 'tabs.list': () => ({ tabs: [tab(7, 'mail', hub.held('conv').length ? 'conv' : null), tab(8, 'calendar')] }), 'tabs.take': () => ({ tabId: 7, targetInfo: null }), 'engine.call': snapshot })
  const pcSocket = connectBrowser(hub, pc, { 'tabs.list': () => refuse('switched_off'), 'tabs.take': () => refuse('switched_off') }, false)

  const text = async (args: Record<string, unknown>) => {
    const result = await callUserBrowserTool(hub, 'conv', 'browser_tabs', args)
    return { error: result.isError === true, text: result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n') }
  }
  const list = await text({ action: 'list' })
  assert.match(list.text, /### Tabs in "MacBook" \(default browser/)
  assert.match(list.text, /- tabId 8: \[calendar\]/)
  assert.match(list.text, /- "PC": its switch is off/)
  assert.match(list.text, /- "Mac mini": not connected/)
  assert.equal(pcSocket.sent.some((message) => message.method === 'ring'), false, 'listing never rings')

  // A tab id alone could exist in both browsers: the name says which one.
  const refused = await text({ action: 'take', tabId: 7, browser: 'pc' })
  assert.equal(refused.error, true)
  assert.match(refused.text, /"PC" is switched off/)
  assert.equal(pcSocket.sent.some((message) => message.method === 'ring'), true, 'the browser the agent needs rings')

  const taken = await text({ action: 'take', tabId: 7, browser: 'macbook' })
  assert.equal(taken.error, false, taken.text)
  assert.equal(hub.held('conv')[0]?.deviceId, mac.id)
  assert.match((await text({ action: 'list' })).text, /- 0: \(current\) \[mail\]\(https:\/\/mail\.test\/\) \(taken from the user\) in "MacBook"/)
})

test('the extension carries the page engine, Playwright\'s injected script under a stable version', () => {
  const engine = composeEngine()
  assert.match(engine.version, /^[0-9a-f]{16}$/)
  assert.equal(composeEngine().version, engine.version)
  assert.ok(engine.code.includes('module.exports.InjectedScript()'))
  assert.ok(engine.code.includes('createEngine(__sillageInjected'))
  // Read from the engine itself; the agent's own code runs through the debugger, not the engine.
  for (const action of ['snapshot', 'click', 'type', 'press', 'mark']) assert.ok(engine.actions.includes(action), action)
  assert.equal(engine.actions.includes('evaluate'), false)
  assert.doesNotMatch(engine.code, /(window|global|globalThis)\.eval\(|\(0, ?eval\)|new Function\(/, 'nothing in the engine compiles code from a string')
})

test('the daemon states its protocol, so a newer extension can ask for a newer Sillage', () => {
  const { hub } = setup()
  const socket = new FakeSocket()
  hub.acceptExtension(socket as never)
  assert.deepEqual(socket.sent[0], { event: 'challenge', params: { nonce: (socket.sent[0] as { params: { nonce: string } }).params.nonce, protocol: USER_BROWSER_PROTOCOL_VERSION } })
})

test('a known extension of the previous protocol is told to update, and the settings and tools say so', async () => {
  const { devices, hub } = setup()
  const mac = devices.create('alex', 'MacBook')
  const socket = new FakeSocket()
  hub.acceptExtension(socket as never)
  const { nonce } = (socket.sent[0] as { params: { nonce: string } }).params
  socket.receive({ event: 'hello', params: { protocol: 1, deviceId: mac.id, nonce: 'n'.repeat(32), proof: sign(mac.secret, USER_BROWSER_PROOF_LABELS.extension + nonce), version: '0.6.0', enabled: true, userAgent: '', userScripts: true } })
  assert.equal(socket.closed?.code, CLOSE.outdated)
  assert.deepEqual(hub.devicesOf('alex').map(({ online, outdated, version }) => ({ online, outdated, version })), [{ online: false, outdated: true, version: '0.6.0' }])
  // A stranger gets no such courtesy: its proof fails first.
  const stranger = new FakeSocket()
  hub.acceptExtension(stranger as never)
  stranger.receive({ event: 'hello', params: { protocol: 1, deviceId: mac.id, nonce: 'n'.repeat(32), proof: 'f'.repeat(64), version: '0.6.0', enabled: true, userAgent: '' } })
  assert.equal(stranger.closed?.code, CLOSE.unauthorized)

  const pc = devices.create('alex', 'PC')
  connectBrowser(hub, pc, { 'tabs.list': () => ({ tabs: [] }) })
  const list = await callUserBrowserTool(hub, 'conv', 'browser_tabs', { action: 'list' })
  assert.match(list.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'), /"MacBook": its Sillage extension is too old to connect/)
  // Once updated, it connects as any other.
  connectBrowser(hub, mac, {}, true, '0.7.0')
  assert.equal(hub.devicesOf('alex').find((device) => device.label === 'MacBook')?.outdated, false)
})

test('a tool needing an action the extension lacks is refused with an explanation, before reaching it', async () => {
  const { devices, hub } = setup()
  const mac = devices.create('alex', 'MacBook')
  const socket = connectBrowser(hub, mac, {
    'tabs.list': () => ({ tabs: [tab(7, 'mail', hub.held('conv').length ? 'conv' : null)] }),
    'tabs.take': () => ({ tabId: 7, targetInfo: null }),
    'engine.call': (params) => (params.name === 'snapshot' ? { value: { url: 'https://mail.test/', title: 'mail', yaml: '- button "Send" [ref=e1]' } } : { value: true }),
  }, true, '0.7.0', ACTIONS.filter((action) => action !== 'hover'))
  const taken = await callUserBrowserTool(hub, 'conv', 'browser_tabs', { action: 'take', tabId: 7 })
  assert.equal(taken.isError, undefined, JSON.stringify(taken))
  const hovered = await callUserBrowserTool(hub, 'conv', 'browser_hover', { element: 'Send', target: 'e1' })
  assert.equal(hovered.isError, true)
  assert.match(hovered.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'), /"MacBook" \(0\.7\.0\) cannot do this yet/)
  assert.equal(socket.sent.some((message) => message.method === 'engine.call' && (message.params as { name?: string }).name === 'hover'), false)
})

test('the extension falls back to the same default look as the protocol', async () => {
  const source = await readFile(join(extension, 'src/theme.ts'), 'utf8')
  const { mode, hue, tint } = DEFAULT_USER_BROWSER_THEME
  assert.ok(source.includes(`DEFAULT_THEME: Theme = { mode: '${mode}', hue: ${hue}, tint: ${tint} }`))
})

test('the desktop app sends the link page to the user browser, at the path the protocol names', async () => {
  const source = await readFile(fileURLToPath(new URL('../../desktop/src/main.ts', import.meta.url)), 'utf8')
  assert.ok(source.includes(`new URL(url).pathname === '${USER_BROWSER_LINK_BROWSER_PATH}'`))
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
  assert.equal(hub.rename('alex', device.id, 'MacBook'), 'renamed')
  assert.equal(new DbDeviceStore(db).get(device.id)?.label, 'MacBook', 'names survive a restart')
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

test('switching "Your browser" off in Sillage cuts agents off at once and gives the tabs back', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-user-browser-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'alex', username: 'alex', displayName: 'Alex', passwordHash: '', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'conv', projectId: null, userId: 'alex', agent: 'claude', title: 'Fix login', status: 'idle', config: '{}', createdAt: 1, updatedAt: 1 } as typeof conversations.$inferInsert).run()
  const hub = createUserBrowserHub(db, { paths: { data: dir } } as Config)
  const released: number[] = []
  const socket = connectBrowser(hub, new DbDeviceStore(db).create('alex', 'MacBook'), {
    'tabs.list': () => ({ tabs: [tab(7, 'mail', 'conv')] }),
    'tabs.take': () => ({ tabId: 7, targetInfo: null }),
    'tabs.release': (params) => { released.push(params.tabId as number); return {} },
  })
  t.after(() => socket.close(1000, 'done'))
  assert.equal((await hub.listTabs('conv')).length, 1)
  await hub.take('conv', 7)
  assert.equal(hub.held('conv').length, 1)

  // A session started before the switch keeps its tools: every call is checked, not the launch.
  writeFeatures(db, 'alex', { userBrowser: false })
  await assert.rejects(hub.listTabs('conv'), { code: 'feature_off', message: /turned off "Your browser"/ })
  await assert.rejects(async () => hub.navigate('conv', 7, 'https://example.test/'), { code: 'feature_off' })
  hub.switchedOff('alex')
  assert.deepEqual(hub.held('conv'), [], 'nothing held any more')
  await new Promise((done) => setImmediate(done))
  assert.deepEqual(released, [7], 'the tab goes back to the person, still open')

  writeFeatures(db, 'alex', { userBrowser: true })
  assert.equal((await hub.listTabs('conv')).length, 1, 'on again: the next call goes through')
})

test('extension upgrades the original switch and replaces only the confirmed origin, always off', () => {
  const first = { instance: 'https://work.example', deviceId: 'same', secret: 'first' }
  const second = { instance: 'https://home.example', deviceId: 'same', secret: 'second' }
  const old = { link: first, enabled: true, label: 'Desk', theme: DEFAULT_USER_BROWSER_THEME }
  const migrated = profilesOf(old)
  assert.deepEqual(migrated, [old])
  const both = withLink(migrated, second)
  assert.deepEqual(both, [old, { link: second, enabled: false }])
  const next = { ...first, secret: 'replacement' }
  assert.equal(sameLink(first, next), false)
  assert.equal(sameLink(first, { ...first, instance: second.instance }), false)
  assert.deepEqual(withLink(both, next), [{ link: second, enabled: false }, { link: next, enabled: false }])
  assert.deepEqual(profilesOf({ ...old, profiles: [] }), [])
})

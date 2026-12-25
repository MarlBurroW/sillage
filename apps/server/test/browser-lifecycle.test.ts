import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import websocket from '@fastify/websocket'
import Fastify from 'fastify'
import { browserProfiles, conversationBrowserProfiles, conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { browserClientMessageSchema, DEFAULT_CLAUDE_CONFIG, type BrowserServerMessage } from '@sillage/protocol'
import { CdpConnection } from '../src/browser/cdp.js'
import { directoriesInUse } from '../src/browser/chromium.js'
import { BrowserManager, type BrowserOwner } from '../src/browser/manager.js'
import { registerBrowserRoutes } from '../src/browser/routes.js'
import type { Config } from '../src/config.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import type { OutgoingNotification } from '../src/notifications/dispatcher.js'
import { logCapture } from './log-support.js'

/**
 * What `BrowserManager` makes of its browsers' lives (card #253): one Chromium per directory
 * whatever is asked meanwhile, and nobody left guessing when one does not open or goes away. The
 * engine is a stand-in (`fixtures/chromium-engine.mjs`), whose faults the tests choose.
 */

const FAKE = fileURLToPath(new URL('./fixtures/chromium-engine.mjs', import.meta.url))

async function harness(t: TestContext) {
  // Accented, as many people's home directories are.
  const dir = await mkdtemp(join(tmpdir(), 'sillage-bröwser-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  const engine = join(dir, 'chrome')
  await writeFile(engine, `#!/bin/sh\nTMPDIR='${dir}' exec '${process.execPath}' '${FAKE}' "$@"\n`)
  await chmod(engine, 0o755)
  const before = { ...process.env }
  process.env.SILLAGE_BROWSER_EXECUTABLE = engine
  // Without systemd's scope: the test's processes stay the test's.
  delete process.env.XDG_RUNTIME_DIR
  const config = { paths: { data: dir }, server: { host: '127.0.0.1', port: 7400 } } as unknown as Config
  const sent: OutgoingNotification[] = []
  const resolved: string[] = []
  const { logger, lines } = logCapture()
  const browsers = new BrowserManager(db, config, {
    notifications: {
      dispatch: async (_userId: string, notification: OutgoingNotification) => { sent.push(notification) },
      resolve: (source: { id: string }) => { resolved.push(source.id) },
    },
    logger: logger.child({ subsystem: 'browser' }),
  })
  /** Directories where a browser was taken for one an earlier daemon left, as the manager logged them. */
  const reclaimed = () => lines.filter((line) => line.msg === 'closed a browser an earlier run had left').map((line) => String(line.dir))
  t.after(async () => {
    await browsers.shutdown()
    assert.deepEqual(await directoriesInUse(dir), [], 'the test left no browser running')
    for (const name of ['SILLAGE_BROWSER_EXECUTABLE', 'XDG_RUNTIME_DIR', 'FAKE_CHROMIUM', 'FAKE_CHROMIUM_VERSION']) {
      if (before[name] === undefined) delete process.env[name]
      else process.env[name] = before[name]
    }
    sqlite.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })

  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'p', workspacePath: dir, ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  const conversation = (id: string): BrowserOwner => {
    db.insert(conversations).values({ id, projectId: 'p', userId: 'u', agent: 'claude', title: id, status: 'idle', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1 } as typeof conversations.$inferInsert).run()
    return { kind: 'conversation', conversationId: id }
  }
  const profile = (id: string): BrowserOwner => {
    db.insert(browserProfiles).values({ id, name: id, description: '', ownerId: 'u', projectId: null, lastUsedAt: null, createdAt: 1, updatedAt: 1 }).run()
    return { kind: 'profile', profileId: id }
  }
  const dirOf = (owner: BrowserOwner) => (owner.kind === 'profile' ? join(dir, 'browser', 'persistent', owner.profileId) : join(dir, 'browser', 'profiles', owner.conversationId))
  /** A DevTools connection of the test's own to a running browser. */
  const devtools = async (owner: BrowserOwner) => {
    const [port, path] = (await readFile(join(dirOf(owner), 'DevToolsActivePort'), 'utf8')).split('\n')
    return CdpConnection.open(`ws://127.0.0.1:${port}${path}`)
  }
  const watch = (owner: BrowserOwner) => {
    const seen: BrowserServerMessage[] = []
    const viewer = browsers.addViewer(owner, (message) => seen.push(message))
    return { seen, ...viewer, errors: () => seen.flatMap((message) => (message.t === 'error' ? [message.code] : [])) }
  }
  /** A session's agent: Playwright MCP's end of the proxy, with the version it first asks for. */
  const agent = (conversationId: string) => {
    const received: Array<{ id: number; result?: unknown; error?: { message: string } }> = []
    const closed: Array<{ code: number; reason: string }> = []
    const connection = browsers.attachAgent(conversationId, { send: (text) => received.push(JSON.parse(text)), close: (code, reason) => closed.push({ code, reason }) })
    connection.receive(JSON.stringify({ id: 1, method: 'Browser.getVersion' }))
    return { received, closed, detach: connection.detach }
  }
  return { dir, db, config, browsers, conversation, profile, dirOf, devtools, watch, agent, sent, resolved, reclaimed }
}

async function until(what: string, check: () => unknown): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await check()) return
    await delay(25)
  }
  assert.fail(`Timed out waiting for ${what}`)
}

const cookie = (name: string, domain: string) => ({ cookies: [{ name, domain, value: 'v' }] })

describe('browsers', { skip: process.platform === 'win32' ? 'the stand-in is a shell script' : false }, () => {
  test('a directory has one browser at a time, whatever is asked while it starts or closes', async (t) => {
    const { dir, browsers, conversation, profile, dirOf, devtools, reclaimed } = await harness(t)
    const own = conversation('c1')
    const perso = profile('perso')

    // Asked twice at once: one launch.
    await Promise.all([browsers.openFor(perso), browsers.openFor(perso), browsers.openFor(own)])
    assert.equal((await browsers.list()).length, 2)
    await (await devtools(perso)).send('Storage.setCookies', cookie('session', 'example.com'))

    // Opened again before the previous one is gone: it waits, and finds its sign-ins.
    const closed = Promise.all([browsers.close(perso), browsers.close(own)])
    assert.equal(browsers.isRunning(perso), false, 'out of use at once')
    await Promise.all([browsers.openFor(perso), browsers.openFor(own)])
    await closed
    assert.deepEqual((await browsers.profileCookies('perso')).map((entry) => entry.name), ['session'])
    assert.ok(existsSync(join(dirOf(own), 'Last Version')), 'the end of the close did not take the new browser\'s directory')
    assert.deepEqual(reclaimed(), [], 'a browser closing is not one left by an earlier run')

    // Closed while it starts: it does not stay open behind whoever closed it.
    await browsers.close(own)
    const opening = browsers.openFor(own).catch(() => {})
    await browsers.close(own)
    await opening
    assert.equal(browsers.isRunning(own), false)
    assert.deepEqual(await directoriesInUse(dir), [dirOf(perso)])
  })

  test('what a person opens in a browser someone else is starting stays open, and is opened once', async (t) => {
    const { db, browsers, conversation, profile, devtools, watch } = await harness(t)
    conversation('c1')
    const perso = profile('perso')
    db.insert(conversationBrowserProfiles).values({ conversationId: 'c1', profileId: 'perso', createdAt: 1 }).run()
    // A site's visit, or another session's agent. It runs a moment before its restored tabs are closed.
    const starting = browsers.profileCookies('perso')
    await until('the browser to run', () => browsers.isRunning(perso))
    const panel = watch({ kind: 'conversation', conversationId: 'c1' })
    const tabs = () => panel.seen.findLast((message) => message.t === 'state')?.browser?.tabs.length
    await panel.handle({ t: 'open' })
    await starting
    await until('the panel to show the tab opened for them', () => tabs() === 1)

    // Opened again later by someone else, as it watches: it asked for nothing this time.
    await (await devtools(perso)).send('Browser.close').catch(() => {})
    await until('the browser to be gone', () => tabs() === undefined)
    await browsers.profileCookies('perso')
    await until('the panel to show the next one', () => tabs() !== undefined)
    await delay(100)
    assert.equal(tabs(), 0)
  })

  test('a daemon closes what the previous one left, and keeps the profiles\' sign-ins', async (t) => {
    const { dir, browsers, conversation, profile, dirOf, reclaimed } = await harness(t)
    const own = conversation('c1')
    const perso = profile('perso')
    await browsers.prepareProfile('perso')
    await mkdir(dirOf(own), { recursive: true })
    await mkdir(join(dir, 'browser', 'ua-abc'), { recursive: true })
    const left = [perso, own].map((owner) => {
      const child = spawn(process.env.SILLAGE_BROWSER_EXECUTABLE ?? '', ['--remote-debugging-port=0', `--user-data-dir=${dirOf(owner)}`], { stdio: 'ignore' })
      t.after(() => { child.kill('SIGKILL') })
      return child
    })
    await until('the browsers of the previous daemon', async () => (await directoriesInUse(dir)).length === 2 && existsSync(join(dirOf(perso), 'DevToolsActivePort')) && existsSync(join(dirOf(own), 'DevToolsActivePort')))

    const recovery = browsers.recover()
    // A launch asked meanwhile waits for it.
    await browsers.openFor(perso)
    await recovery
    assert.deepEqual(reclaimed().sort(), [dirOf(perso), dirOf(own)].sort(), 'each closed once, before anything starts')
    assert.ok(left.every((child) => child.exitCode === 0), 'both quit when asked')
    assert.deepEqual(await directoriesInUse(dir), [dirOf(perso)])
    assert.equal(existsSync(dirOf(own)), false, 'a conversation\'s browser is a throwaway one')
    assert.equal(existsSync(join(dir, 'browser', 'ua-abc')), false)
  })

  test('past the limit, the browser unused for longest makes room, never one in use or signed in to', async (t) => {
    const { browsers, conversation, profile, devtools, watch, agent, db } = await harness(t)
    const names = ['c1', 'c2', 'c3', 'c4', 'c5']
    for (const name of names) await browsers.openFor(conversation(name))
    await (await devtools({ kind: 'conversation', conversationId: 'c1' })).send('Storage.setCookies', cookie('user_session', 'github.com'))
    profile('perso')
    conversation('c0')
    db.insert(conversationBrowserProfiles).values({ conversationId: 'c0', profileId: 'perso', createdAt: 1 }).run()
    // Agents stay connected long after their last command.
    const agents = { c0: agent('c0'), c2: agent('c2') }
    await until('the agents\' browsers', () => agents.c0.received.length > 0 && agents.c2.received.length > 0)
    watch({ kind: 'conversation', conversationId: 'c3' })
    const running = () => [...browsers.runningProfileIds(), ...names.filter((name) => browsers.isRunning({ kind: 'conversation', conversationId: name }))]
    const open = (name: string) => { names.push(name); return browsers.openFor(conversation(name)) }
    assert.deepEqual(running(), ['perso', 'c1', 'c2', 'c3', 'c4', 'c5'])
    await assert.rejects(open('c6'), { code: 'too_many_browsers' })

    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 11 * 60_000 })
    await open('c7')
    assert.deepEqual(running(), ['c1', 'c2', 'c3', 'c4', 'c5', 'c7'], 'a profile first: it only loses its tabs')
    assert.match(browsers.takeNotes('c0').join(), /Sillage closed the browser of the profile .* still signed in/)
    await Promise.all([open('c8'), open('c9')])
    assert.deepEqual(running(), ['c1', 'c2', 'c3', 'c7', 'c8', 'c9'], 'then by last use, sparing the one signed in and the one watched')
    await open('c10')
    assert.match(browsers.takeNotes('c2').join(), /Sillage closed your browser, long unused/, 'a connected agent does not hold its browser')
    await assert.rejects(open('c11'), { code: 'too_many_browsers' })
    assert.deepEqual(running(), ['c1', 'c3', 'c7', 'c8', 'c9', 'c10'])
  })

  test('a browser that stops by itself is told to whoever used it, and opens again', async (t) => {
    const { browsers, conversation, devtools, watch, agent } = await harness(t)
    const own = conversation('c1')
    const view = watch(own)
    const first = agent('c1')
    await until('the agent\'s browser', () => first.received.length > 0)
    await until('the view to show its page', () => view.seen.some((message) => message.t === 'loading'))
    // What the person does as it dies, and just after, does not take the place of the reason.
    const cdp = await devtools(own)
    await cdp.send('Fake.hang')
    const reloading = view.handle({ t: 'history', action: 'reload' })
    cdp.send('Fake.crash').catch(() => {})
    await until('the view to learn it', () => view.errors().includes('browser_crashed'))
    await reloading
    await view.handle({ t: 'wheel', x: 1, y: 1, deltaX: 0, deltaY: 10, modifiers: 0 })
    assert.deepEqual(view.errors(), ['browser_crashed'])
    assert.deepEqual(view.seen.at(-1), { t: 'state', browser: null, watching: null })
    await until('the agent\'s connection to end', () => first.closed.length > 0)
    assert.match(browsers.takeNotes('c1').join(), /Your browser stopped by itself: its tabs, and any sign-in made in it, are gone/)

    const second = agent('c1')
    await until('the next browser', () => second.received.length > 0)
    assert.equal(second.received[0]?.error, undefined)
  })

  test('a stalled picture cannot block a different tab or redirect typing into it', async (t) => {
    const { browsers, conversation, watch } = await harness(t)
    process.env.FAKE_CHROMIUM = 'stalled-picture'
    const own = conversation('c1')
    await browsers.openFor(own)
    const panel = watch(own)
    const state = () => panel.seen.findLast((message) => message.t === 'state')
    await until('the first screenshot to stall', () => state()?.browser?.tabs[0]?.title === 'stalled')
    const first = state()?.watching
    assert.ok(first)
    const started = performance.now()
    const opened = panel.handle({ t: 'newTab', url: 'https://example.test/' })
    await until('the second tab to draw', () => panel.seen.some((message) => message.t === 'frame'))
    await opened
    assert.ok(performance.now() - started < 3000, 'the second tab did not wait for the four-second screenshot timeout')
    const second = state()?.watching
    assert.ok(second && second !== first)
    const frame = panel.seen.find((message) => message.t === 'frame')
    assert.equal(frame?.targetId, second)
    assert.equal(frame?.data, second)
    const type = (watching: string, text: string) => panel.handle(browserClientMessageSchema.parse({ t: 'text', watching, text }))
    await type(first, 'late')
    await type(second, 'current')
    const titles = panel.seen.flatMap((message) => message.t === 'state' ? message.browser?.tabs.map((tab) => tab.title) ?? [] : [])
    assert.ok(titles.includes('current'))
    assert.ok(!titles.includes('late'))
    assert.deepEqual(panel.errors(), [])
  })

  test('a page that crashes is told to whoever watches it, until one loads there again', async (t) => {
    const { browsers, conversation, devtools, watch } = await harness(t)
    const own = conversation('c1')
    await browsers.openFor(own)
    const view = watch(own)
    const frames = () => view.seen.filter((message) => message.t === 'frame').length
    await until('the view to show its page', () => frames() > 0)
    const cdp = await devtools(own)
    const { targetInfos: [page] } = await cdp.send<{ targetInfos: Array<{ targetId: string }> }>('Target.getTargets')
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page!.targetId, flatten: true })
    cdp.send('Page.crash', {}, sessionId).catch(() => {})
    await until('the view to learn it', () => view.errors().length > 0)
    // What they do there meanwhile neither waits for an answer nor takes the place of the reason,
    // and the view's new size, the banner taking its part of it, waits for the next page.
    await view.handle({ t: 'viewport', size: { width: 900, height: 700, scale: 1 } })
    await view.handle({ t: 'mouse', type: 'mousePressed', x: 1, y: 1, button: 'left', clickCount: 1, modifiers: 0 })
    await view.handle({ t: 'copy' })
    assert.deepEqual(view.errors(), ['page_crashed'])
    const late = watch(own)
    await until('someone who comes after to learn it', () => late.errors().length > 0)
    assert.deepEqual(late.errors(), ['page_crashed'])

    const drawn = frames()
    await view.handle({ t: 'history', action: 'reload' })
    await until('the page to be drawn again', () => frames() > drawn)
    assert.deepEqual(view.errors(), ['page_crashed'])
    assert.equal(browsers.isRunning(own), true)
  })

  test('the agents that used a browser are told it closed, still connected or not, unless they moved to another', async (t) => {
    const { db, browsers, conversation, profile, agent } = await harness(t)
    const own = conversation('c1')
    const perso = profile('perso')
    const first = agent('c1')
    await until('the agent\'s browser', () => first.received.length > 0)
    first.detach()
    await browsers.closeByPerson(own)
    assert.match(browsers.takeNotes('c1').join(), /The user closed your browser/)

    db.insert(conversationBrowserProfiles).values({ conversationId: 'c1', profileId: 'perso', createdAt: 1 }).run()
    const second = agent('c1')
    await until('the profile\'s browser', () => second.received.length > 0)
    db.delete(conversationBrowserProfiles).run()
    browsers.resetConversation('c1')
    second.detach()
    await browsers.closeByPerson(perso)
    assert.deepEqual(browsers.takeNotes('c1'), [])
  })

  test('a browser that no longer answers is given up on, at its third missed check', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
    const { dir, browsers, conversation, devtools, watch } = await harness(t)
    // The minute's health check is part of the upkeep the daemon starts with its services.
    browsers.startUpkeep()
    const own = conversation('c1')
    await browsers.openFor(own)
    const view = watch(own)
    await until('the view', () => view.seen.length > 0)
    await (await devtools(own)).send('Fake.hang')
    for (let check = 0; check < 3; check++) {
      assert.deepEqual(view.errors(), [], `after ${check} missed checks`)
      t.mock.timers.tick(60_000)
      await delay(20)
      t.mock.timers.tick(10_000)
      await delay(20)
    }
    assert.deepEqual(view.errors(), ['browser_crashed'])
    // It is asked to quit, and does not answer that either.
    t.mock.timers.tick(3000)
    await until('its process to end', async () => (await directoriesInUse(dir)).length === 0)
    await browsers.openFor(own)
    assert.equal(browsers.isRunning(own), true)
  })

  test('an agent reads why its browser does not open, whole, and so does whoever watches', async (t) => {
    const { dir, browsers, conversation, agent, watch } = await harness(t)
    const own = conversation('c1')
    process.env.FAKE_CHROMIUM = 'no-sandbox'
    const before = watch(own)
    const refused = agent('c1')
    const meanwhile = watch(own)
    assert.deepEqual([before.seen, meanwhile.seen], [false, true].map((starting) => [{ t: 'state', browser: null, watching: null, starting }]))
    await until('the refusal', () => refused.closed.length > 0)
    assert.deepEqual([before.errors(), meanwhile.errors()], [['no_sandbox'], ['no_sandbox']], 'the panel would say it is starting for ever')
    await before.handle({ t: 'open' })
    assert.deepEqual([before.errors().length, meanwhile.errors().length], [2, 2], 'each try is told once')
    before.detach()
    meanwhile.detach()
    const reason = refused.received.find((message) => message.id === 1)?.error?.message ?? ''
    assert.match(reason, /cannot create its sandbox/)
    const { problem } = (await browsers.install.status()).engine!
    assert.ok(reason.endsWith(problem!.message), reason)
    assert.equal(refused.closed[0]?.code, 1011)
    assert.ok(Buffer.byteLength(refused.closed[0]?.reason ?? '') <= 123, 'a longer close reason throws')
    assert.equal(problem!.code, 'no_sandbox', 'and Settings show it')

    delete process.env.FAKE_CHROMIUM
    const opened = agent('c1')
    await until('the browser', () => opened.received.length > 0)
    assert.equal((await browsers.install.status()).engine?.problem, null)

    // What the daemon meets itself, before any Chromium, is told the same. Root may write anywhere.
    if (process.getuid?.() === 0) return
    const profiles = join(dir, 'browser', 'profiles')
    await chmod(profiles, 0o500)
    await assert.rejects(browsers.openFor(conversation('c2')), { code: 'data_unwritable', message: /EACCES/ }).finally(() => chmod(profiles, 0o700))
  })

  test('a request that needs a browser fails with the reason it did not open', async (t) => {
    const { db, config, browsers, conversation, profile, resolved } = await harness(t)
    conversation('c1')
    profile('perso')
    const site = browsers.sites.add('perso', 'https://example.com/')
    const app = Fastify()
    t.after(() => app.close())
    app.addHook('preHandler', async (request) => { request.user = db.select().from(users).get() })
    registerErrorHandler(app)
    await app.register(websocket)
    registerBrowserRoutes(app, { db, config } as AppContext, { browsers, sessions: { isWarm: () => false, reloadConfig: async () => {} } })
    process.env.FAKE_CHROMIUM = 'no-sandbox'
    for (const [method, url, payload] of [
      ['PUT', '/api/conversations/c1/browser/profile', { profileId: 'perso', open: true }],
      ['GET', '/api/browser-profiles/perso/cookies/export', undefined],
      ['POST', '/api/browser-profiles/perso/cookies/import', { cookies: [{ name: 'a', value: 'b', domain: 'example.com' }] }],
      ['GET', `/api/browser-profiles/perso/sites/${site.id}/cookies`, undefined],
      ['DELETE', `/api/browser-profiles/perso/sites/${site.id}?signOut=1`, undefined],
    ] as const) {
      const response = await app.inject({ method, url, ...(payload ? { payload } : {}) })
      const { error } = response.json<{ error: { code: string; message: string } }>()
      assert.deepEqual([response.statusCode, error.code], [502, 'no_sandbox'], url)
      assert.match(error.message, /cannot create its sandbox/)
    }
    resolved.length = 0
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/browser-profiles/perso' })).statusCode, 204)
    assert.ok(resolved.includes('browser-profile:perso'), 'nothing left to open from its notification')
  })

  test('a page that moves as its profile is deleted does not stop the daemon', async (t) => {
    const { db, browsers, profile, resolved, devtools, watch } = await harness(t)
    const perso = profile('perso')
    await browsers.openFor(perso)
    resolved.length = 0
    const view = watch(perso)
    // With its project or its account: nothing closes its browser until the next minute.
    db.delete(browserProfiles).run()
    await (await devtools(perso)).send('Target.createTarget', { url: 'https://example.com/' })
    await until('the view to follow it', () => view.seen.some((message) => message.t === 'state' && message.browser?.tabs.some((tab) => tab.url === 'https://example.com/')))
    await browsers.sweepProfiles()
    assert.equal(browsers.isRunning(perso), false)
    assert.deepEqual(resolved, ['browser-profile:perso'])
  })

  test('a profile is never opened with an older browser, its owner is told once, until it opens again', async (t) => {
    const { browsers, profile, conversation, dirOf, devtools, watch, agent, db, sent, resolved } = await harness(t)
    const perso = profile('perso')
    conversation('c1')
    db.insert(conversationBrowserProfiles).values({ conversationId: 'c1', profileId: 'perso', createdAt: 1 }).run()
    process.env.FAKE_CHROMIUM_VERSION = '160.0.1.2'
    await browsers.openFor(perso)
    await (await devtools(perso)).send('Storage.setCookies', cookie('session', 'example.com'))
    await browsers.close(perso)
    const before = await readFile(join(dirOf(perso), 'fake-cookies.json'), 'utf8')

    // The recent engine is gone, as from a Playwright cache: an older one is all there is.
    process.env.FAKE_CHROMIUM_VERSION = '159.9.9.9'
    const view = watch(perso)
    await until('the refusal', () => view.errors().length > 0)
    assert.deepEqual(view.errors(), ['engine_outdated'])
    assert.equal(sent.length, 0, 'someone looking at it needs no notification')
    for (let i = 0; i < 2; i++) {
      const refused = agent('c1')
      await until('the agent\'s refusal', () => refused.closed.length > 0)
      assert.match(refused.received[0]?.error?.message ?? '', /last opened with Chromium 160, .* is Chromium 159.* has to update \S+, which SILLAGE_BROWSER_EXECUTABLE chooses/)
    }
    assert.deepEqual(sent.map((notification) => notification.toast), [{ kind: 'browserSite', profileId: 'perso', profileName: 'perso', domain: null, state: 'unopened', reason: 'engine_outdated' }])
    assert.equal(await readFile(join(dirOf(perso), 'fake-cookies.json'), 'utf8'), before, 'its cookies were not touched')

    process.env.FAKE_CHROMIUM_VERSION = '161.0.0.1'
    resolved.length = 0
    await browsers.openFor(perso)
    assert.deepEqual(resolved, ['browser-profile:perso'])
    assert.deepEqual((await browsers.profileCookies('perso')).map((entry) => entry.name), ['session'])
  })

  test('a daemon that stops is held neither by a browser that hangs nor by one that does as it starts', async (t) => {
    const { dir, browsers, conversation, profile, dirOf, devtools } = await harness(t)
    const perso = profile('perso')
    const own = conversation('c1')
    const stuck = conversation('c2')
    await Promise.all([browsers.openFor(perso), browsers.openFor(own)])
    await (await devtools(perso)).send('Storage.setCookies', cookie('session', 'example.com'))
    await (await devtools(own)).send('Fake.hang')
    process.env.FAKE_CHROMIUM = 'stuck'
    browsers.openFor(stuck).catch(() => {})
    await until('its process', async () => (await directoriesInUse(dir)).includes(dirOf(stuck)))

    const started = Date.now()
    await browsers.shutdown()
    assert.ok(Date.now() - started < 9000, `${Date.now() - started} ms, where the daemon has 12 s for everything`)
    assert.match(await readFile(join(dirOf(perso), 'fake-cookies.json'), 'utf8'), /session/, 'the others close cleanly meanwhile')
    // Left to the next daemon, and here to the test.
    for (const owner of [own, stuck]) process.kill(Number(/\d+$/.exec(await readlink(join(dirOf(owner), 'SingletonLock')))?.[0]), 'SIGKILL')
    await until('them to be gone', async () => (await directoriesInUse(dir)).length === 0)
  })

  test('a daemon that stops closes the browsers being opened too, and opens none', async (t) => {
    const { dir, browsers, conversation, profile } = await harness(t)
    await browsers.openFor(profile('perso'))
    const opening = browsers.openFor(conversation('c1')).then(() => 'opened', (err: { code?: string }) => err.code)
    await browsers.shutdown()
    assert.equal(await opening, 'shutting_down')
    assert.deepEqual(await directoriesInUse(dir), [])
    await assert.rejects(browsers.openFor(conversation('c2')), { code: 'shutting_down' })
  })
})

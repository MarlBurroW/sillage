import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { appSettings, conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, PLAYWRIGHT_MCP_PACKAGE, PLAYWRIGHT_MCP_VERSION } from '@sillage/protocol'
import { browserToolsAvailability, handToolsToWarmSessions } from '../src/browser/agent-access.js'
import { BrowserManager } from '../src/browser/manager.js'
import { browserMissingNote, browserToolsNote } from '../src/browser/profile-agents.js'
import type { Config } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import { BrowserSigninRefusal, BrowserSigninRequests, pendingSignin } from '../src/browser/signin-requests.js'

/**
 * Card #234: a session whose CLI lacked the `sillage-browser` server was offered the panel's
 * browser and the profiles anyway, and nobody was told. What decides whether the agent can reach
 * that browser, and what it is told either way.
 */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-browser-access-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  // An engine the host "has": any executable will do, nothing is launched.
  const previous = process.env.SILLAGE_BROWSER_EXECUTABLE
  process.env.SILLAGE_BROWSER_EXECUTABLE = process.execPath
  t.after(() => {
    if (previous === undefined) delete process.env.SILLAGE_BROWSER_EXECUTABLE
    else process.env.SILLAGE_BROWSER_EXECUTABLE = previous
  })
  const config = {
    paths: { data: dir },
    server: { host: '127.0.0.1', port: 7400, publicUrl: 'http://localhost' },
    retention: { autoArchiveSchedule: '0 4 * * *' },
    limits: { maxConcurrentSessions: 4 },
  } as unknown as Config
  const browsers = new BrowserManager(db, config)
  t.after(() => browsers.shutdown())
  // Never install anything from a test: count the attempts instead.
  let installs = 0
  browsers.ensureTools = () => {
    installs++
    return true
  }

  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'p', workspacePath: dir, ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  const conversation = (id: string, strictMcp = false) => {
    const config = JSON.stringify({ ...DEFAULT_CLAUDE_CONFIG, strictMcp })
    db.insert(conversations).values({ id, projectId: 'p', userId: 'u', agent: 'claude', title: id, status: 'idle', config, createdAt: 1, updatedAt: 1 } as typeof conversations.$inferInsert).run()
    return { projectId: 'p', config }
  }
  const familyOn = () => db.insert(appSettings).values({ key: 'agentTools', value: JSON.stringify({ browser: true }), updatedAt: 1 }).run()
  const installMcp = async () => {
    const pkg = join(dir, 'browser', 'mcp', 'node_modules', PLAYWRIGHT_MCP_PACKAGE)
    await mkdir(pkg, { recursive: true })
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ version: PLAYWRIGHT_MCP_VERSION }))
    await writeFile(join(pkg, 'cli.js'), '')
  }
  return { db, config, browsers, conversation, familyOn, installMcp, installs: () => installs }
}

test('the agent reaches the panel\'s browser only with the family on, strict MCP off and the MCP server installed', async (t) => {
  const { db, config, browsers, conversation, familyOn, installMcp, installs } = await harness(t)
  const plain = conversation('c1')
  const strict = conversation('c2', true)

  assert.deepEqual(browserToolsAvailability(db, config, browsers, plain), { available: false, reason: 'family_off', error: null })
  assert.equal(installs(), 0, 'nothing installs while no project wants the family')

  familyOn()
  assert.deepEqual(browserToolsAvailability(db, config, browsers, strict), { available: false, reason: 'strict_mcp', error: null })
  // The user's case: an engine found on the host, the MCP server never installed.
  assert.deepEqual(browserToolsAvailability(db, config, browsers, plain), { available: false, reason: 'installing', error: null })
  assert.equal(installs(), 1, 'its absence starts the installation rather than being reported as ready')

  await installMcp()
  assert.deepEqual(browserToolsAvailability(db, config, browsers, plain), { available: true })
  assert.throws(() => browserToolsAvailability(db, config, browsers, { ...plain, config: '{"agent":"claude","model":7}' }), { code: 'conversation_unreadable' })
})

test('running sessions that started without the tools get them once ready, and only those', async (t) => {
  const { db, config, browsers, conversation, familyOn, installMcp } = await harness(t)
  conversation('without')
  conversation('with')
  conversation('strict', true)
  conversation('cold')
  familyOn()
  await installMcp()
  browsers.recordAgentTools('without', false)
  browsers.recordAgentTools('with', true)
  browsers.recordAgentTools('strict', false)
  browsers.recordAgentTools('cold', false)

  const reloaded: string[] = []
  handToolsToWarmSessions(db, config, browsers, {
    warmConversationIds: () => ['without', 'with', 'strict'],
    reloadConfig: async (id) => { reloaded.push(id) },
  })
  assert.deepEqual(reloaded, ['without'], 'not one that has them, chose strict MCP, or has no CLI running')
})

test('what the agent is told names Sillage\'s browser tools apart from the user\'s own', async (t) => {
  const { db } = await harness(t)
  const given = browserToolsNote(db, { id: 'c1', userId: 'u', projectId: 'p' })
  assert.match(given, /Only your `sillage-browser` tools reach the browser the user sees in Sillage/)
  assert.match(given, /DevToolsActivePort/, 'and never to connect to a Sillage browser behind its back')

  const missing = browserMissingNote('installing')
  assert.match(missing, /not available in this session: Sillage is installing them/)
  assert.match(missing, /`playwright` server .* drive a separate browser/)
  assert.match(browserMissingNote('stale'), /Donner l'accès à l'agent/, 'the button the user will see, in French too')
  assert.match(browserMissingNote('install_failed', 'npm is not available'), /\(npm is not available\)/)
})

test('what happened to its browser reaches the agent once, the latest of each kind (card #234)', async (t) => {
  const { browsers } = await harness(t)
  const note = (conversationId: string, key: string, text: string) => browsers['note'](conversationId, key, text)
  note('c1', 'tab:T1', 'opened /a')
  note('c1', 'tab:T1', 'opened /b')
  note('c1', 'closed', 'closed')
  note('c2', 'closed', 'other conversation')
  assert.deepEqual(browsers.takeNotes('c1'), ['opened /b', 'closed'])
  assert.deepEqual(browsers.takeNotes('c1'), [], 'said once')
  assert.deepEqual(browsers.takeNotes('c2'), ['other conversation'])
})

test('an agent asks the user to sign in: the page opens in its browser, one request at a time, and the answer comes back as a message', async (t) => {
  const { db, browsers, conversation } = await harness(t)
  conversation('c1')
  const log = new EventLog(db)
  const opened: Array<{ conversationId?: string; url?: string }> = []
  browsers.openFor = async (_owner, conversationId, url) => { opened.push({ conversationId, url }) }
  const released: string[] = []
  browsers.releaseControl = (conversationId) => { released.push(conversationId) }
  const sent: string[] = []
  const signins = new BrowserSigninRequests(log, { sendMessage: async (_id: string, _key: string, text: string) => { sent.push(text) }, notifyRequest: () => {} } as never, browsers)

  await assert.rejects(signins.request({ id: 'c1' }, { url: 'ftp://files.example.com' }), BrowserSigninRefusal)
  await assert.rejects(signins.request({ id: 'c1' }, {}), BrowserSigninRefusal, 'a page or a site is needed')
  const answer = await signins.request({ id: 'c1' }, { url: 'sso.example.com/login', reason: 'Spark needs your account' })
  assert.match(answer, /End your turn now/)
  assert.deepEqual(opened, [{ conversationId: 'c1', url: 'https://sso.example.com/login' }], 'the page opens in the conversation\'s browser')
  await assert.rejects(signins.request({ id: 'c1' }, { site: 'other.example.com' }), BrowserSigninRefusal, 'one request at a time')

  const pending = pendingSignin(log, 'c1')
  assert.equal(pending?.site, 'sso.example.com')
  assert.equal(await signins.resolve('c1', 'not-it', 'done'), false)
  assert.equal(await signins.resolve('c1', pending!.requestId, 'done'), true)
  assert.equal(pendingSignin(log, 'c1'), null)
  assert.deepEqual(released, ['c1'], 'the hand goes back to the agent')
  assert.match(sent[0] ?? '', /signed in to sso\.example\.com/)
  assert.equal(await signins.resolve('c1', pending!.requestId, 'dismissed'), false, 'answered once')
})

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, runMigrations, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, DEFAULT_ONBOARDING, featureOn, requestableFeatures, type FeatureSetup, type InstanceProfile, type UserSettingsDto, type WelcomeProfile } from '@sillage/protocol'
import { applyEvent, emptyChatState, type FeatureProposalItem } from '@sillage/protocol/chat-state'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { AppContext } from '../src/http/context.js'
import { EventLog } from '../src/events/event-log.js'
import { FeatureProposals, proposableFeaturesNote } from '../src/features/proposals.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerFeatureProposalRoutes } from '../src/http/routes/feature-proposals.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { readUserSettings, writeFeatures, writeOnboarding } from '../src/settings/user-settings.js'
import { AppEvents } from '../src/events/app-events.js'

/**
 * Agents offering a feature the person's profile left out of their interface (card 285): only
 * those off by the preset alone, once per conversation, and either answer sets the switch.
 */
async function harness(t: TestContext, { profile = 'server' as InstanceProfile, welcomeProfile = 'nonTechnical' as WelcomeProfile | null, setupReady = undefined as ((userId: string, setup: FeatureSetup) => boolean) | undefined } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-proposals-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'talk', projectId: null, userId: 'owner', agent: 'claude', title: 'Discussion', status: 'idle', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1,
  } as typeof conversations.$inferInsert).run()
  if (welcomeProfile) writeOnboarding(db, 'owner', { ...DEFAULT_ONBOARDING, answers: { ...DEFAULT_ONBOARDING.answers, profile: welcomeProfile } })

  const log = new EventLog(db)
  const settingsPushed: string[] = []
  let newsFetched = 0
  const proposals = new FeatureProposals(db, log, profile, { settingsChanged: (userId) => settingsPushed.push(userId), newsOn: () => { newsFetched++ }, setupReady })
  const ctx = { db, config: { paths: { data: dir, memory: join(dir, 'memory') } } } as unknown as AppContext
  const sessions = { notifyRequest() {} } as unknown as SessionManager
  const requests = new AgentRequests(ctx, { events: new AppEvents(), sessions, registry: {} as AgentRegistry, log, featureProposals: proposals })

  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerFeatureProposalRoutes(app, ctx, proposals)
  t.after(() => app.close())

  // Through the real MCP server, as the agent of a personal discussion calls it.
  const mcp = async (args: object) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: '', SILLAGE_MCP_PERSONAL: '1', SILLAGE_MCP_CONVERSATION: 'talk', SILLAGE_MCP_MEMORY_ROOT: join(dir, 'memory') },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'propose_feature', arguments: args } }) + '\n')
    const deadline = Date.now() + 10000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    const result = JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
    return { text: result.content[0]!.text, isError: result.isError === true }
  }
  const answer = (requestId: string, outcome: 'accepted' | 'declined', user = 'owner') =>
    app.inject({ method: 'POST', url: `/api/conversations/talk/feature-proposals/${requestId}`, headers: { 'x-user': user }, payload: { outcome } })
  const offers = () => {
    let state = emptyChatState()
    for (const entry of log.latest('talk', ['feature.proposed', 'feature.proposal_resolved', 'feature.enabled'], 100).reverse()) state = applyEvent(state, entry.seq, entry.ts, entry.event)
    return state.items.filter((item): item is FeatureProposalItem => item.kind === 'feature_proposal')
  }
  return { db, proposals, settingsPushed, mcp, answer, offers, newsFetched: () => newsFetched }
}

test('what may be offered: off by the profile alone, never by the person, and existing here', async (t) => {
  const { db, proposals } = await harness(t)
  const offered = proposals.proposable('owner')
  for (const id of ['terminals', 'worktrees', 'radio', 'voice', 'git'] as const) assert.ok(offered.includes(id), id)
  // On for every profile, or kept on their own settings' switch.
  for (const id of ['board', 'phoneNotifications', 'userBrowser', 'news', 'usageResume'] as const) assert.ok(!offered.includes(id), id)
  writeFeatures(db, 'owner', { worktrees: false, terminals: true })
  assert.ok(!proposals.proposable('owner').includes('worktrees'), 'switched off by the person')
  assert.ok(!proposals.proposable('owner').includes('terminals'), 'already on')

  const unset = await harness(t, { welcomeProfile: null })
  assert.deepEqual(unset.proposals.proposable('owner'), [], 'no profile: everything is on')
  const developer = await harness(t, { welcomeProfile: 'developer' })
  assert.deepEqual(developer.proposals.proposable('owner'), ['machines', 'radio', 'voice'])

  assert.equal(proposableFeaturesNote([]), null)
  assert.match(proposableFeaturesNote(['radio', 'terminals'])!, /radio \(.+\), terminals \(.+\)\..*`propose_feature`/)
})

test('an offer posts a card once; the owner turns the feature on from it', async (t) => {
  const { db, mcp, answer, offers, settingsPushed } = await harness(t)
  const posted = await mcp({ feature: 'terminals', reason: 'To run your tests in one click.' })
  assert.equal(posted.isError, false, posted.text)
  assert.match(posted.text, /on a card/)
  const [offer] = offers()
  assert.deepEqual({ feature: offer?.feature, reason: offer?.reason, status: offer?.status }, { feature: 'terminals', reason: 'To run your tests in one click.', status: 'pending' })

  const again = await mcp({ feature: 'terminals' })
  assert.equal(again.isError, true)
  assert.match(again.text, /already offered/)
  assert.equal((await mcp({ feature: 'teleport' })).isError, true)
  assert.equal((await mcp({ feature: 'radio', reason: 'x'.repeat(301) })).isError, true)
  assert.match((await mcp({ feature: 'board' })).text, /already on/)
  assert.equal((await mcp({ feature: 'board', asked: true })).isError, false, 'asking for what is on is no error')

  assert.equal((await answer(offer!.id, 'accepted', 'other')).statusCode, 404, 'a private conversation is invisible to another account')
  const accepted = await answer(offer!.id, 'accepted')
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.equal(accepted.json<UserSettingsDto>().features?.terminals, true)
  assert.equal(featureOn(readUserSettings(db, 'owner'), 'terminals'), true)
  assert.deepEqual(offers().map((item) => item.status), ['accepted'])
  assert.deepEqual(settingsPushed, ['owner'], 'open windows reread their settings')
  assert.equal((await answer(offer!.id, 'accepted')).statusCode, 404, 'answered once')
})

test('a declined offer keeps the feature off and is never made again', async (t) => {
  const { db, proposals, mcp, answer, offers } = await harness(t)
  assert.equal((await mcp({ feature: 'radio' })).isError, false)
  const declined = await answer(offers()[0]!.id, 'declined')
  assert.equal(declined.statusCode, 200, declined.body)
  assert.equal(readUserSettings(db, 'owner').features?.radio, false, 'the person\'s own choice now')
  assert.ok(!proposals.proposable('owner').includes('radio'))
  // Not even from another conversation: the switch is the account's.
  db.insert(conversations).values({
    id: 'later', projectId: null, userId: 'owner', agent: 'claude', title: 'Later', status: 'idle', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 2, updatedAt: 2,
  } as typeof conversations.$inferInsert).run()
  assert.throws(() => proposals.propose({ id: 'later', userId: 'owner' }, { feature: 'radio' }), /switched it off themselves/)
})

test('a feature the person asks for is on at once, whoever switched it off', async (t) => {
  const { db, proposals, mcp, offers, settingsPushed, newsFetched } = await harness(t)
  writeFeatures(db, 'owner', { worktrees: false })
  const turned = await mcp({ feature: 'worktrees', asked: true })
  assert.equal(turned.isError, false, turned.text)
  assert.match(turned.text, /on in their interface now/)
  assert.equal(featureOn(readUserSettings(db, 'owner'), 'worktrees'), true)
  assert.deepEqual(offers().map((item) => [item.feature, item.status, item.asked]), [['worktrees', 'accepted', true]])
  assert.deepEqual(settingsPushed, ['owner'])
  // One that may need something says the card sets it up; asking twice changes nothing.
  assert.match((await mcp({ feature: 'voice', asked: true })).text, /may still need a speech service.*the card in this conversation sets it up if so\. Point to the card by what it does, never by where it is/)
  assert.match((await mcp({ feature: 'voice', asked: true })).text, /already on/)
  assert.equal(offers().length, 2)
  assert.equal(settingsPushed.length, 2)
  // The two with a setting of their own: never offered, but turned on when asked for, the news
  // fetching its feeds at once.
  assert.match((await mcp({ feature: 'usageResume' })).text, /not offered/)
  const resume = await mcp({ feature: 'usageResume', asked: true })
  assert.match(resume.text, /usage limits section/)
  assert.equal(readUserSettings(db, 'owner').usageLimitResume.enabled, true)
  assert.match((await mcp({ feature: 'news', asked: true })).text, /news section/)
  assert.equal(readUserSettings(db, 'owner').news.enabled, true)
  assert.equal(newsFetched(), 1)

  // What may be asked for: anything off, whoever switched it off; offered: only the preset's.
  writeFeatures(db, 'owner', { board: false })
  assert.ok(requestableFeatures(readUserSettings(db, 'owner'), undefined).includes('board'))
  assert.ok(!proposals.proposable('owner').includes('board'))
  const everything = await harness(t, { welcomeProfile: null })
  assert.deepEqual(requestableFeatures(readUserSettings(everything.db, 'owner'), undefined), [], 'nothing off: the tool is not offered')
})

test('a feature this edition lacks is never offered', async (t) => {
  // Desktop has no pushes; on the hosted edition the preset keeps them on for everyone.
  const { db, proposals } = await harness(t, { profile: 'desktop' })
  writeOnboarding(db, 'owner', { ...DEFAULT_ONBOARDING, answers: { ...DEFAULT_ONBOARDING.answers, profile: 'nonTechnical' } })
  assert.ok(!proposals.proposable('owner').includes('phoneNotifications'))
  assert.throws(() => proposals.propose({ id: 'talk', userId: 'owner' }, { feature: 'phoneNotifications' }), /does not have it/)
  assert.throws(() => proposals.propose({ id: 'talk', userId: 'owner' }, { feature: 'usageResume' }), /not offered/)
})

test('a feature asked for is said to be ready only once what it needs is in place', async (t) => {
  // "Turn on voice": on at once either way, but never called ready while no speech service is connected.
  const missing = await harness(t, { setupReady: (_userId, setup) => setup !== 'voice' })
  const voice = await missing.mcp({ feature: 'voice', asked: true })
  assert.match(voice.text, /on in their interface, but it does nothing yet: it needs a speech service/)
  assert.match(voice.text, /Do not call it ready/)
  assert.equal(featureOn(readUserSettings(missing.db, 'owner'), 'voice'), true)
  writeFeatures(missing.db, 'owner', { git: false })
  assert.match((await missing.mcp({ feature: 'git', asked: true })).text, /now and ready to use/)
  // Without a setup, nothing to check.
  assert.match((await missing.mcp({ feature: 'radio', asked: true })).text, /now and ready to use/)
})

test('agents point to a card by what it does, never by its place', async (t) => {
  // Fourth audit: « the card above » for a card shown below. Where a card shows depends on the
  // conversation (after the turn in the welcome one), so no answer lets the agent guess it.
  const { mcp } = await harness(t, { setupReady: (_userId, setup) => setup !== 'voice' })
  const noPlace = /Point to the card by what it does, never by where it is \(above, below\)/
  assert.match((await mcp({ feature: 'terminals' })).text, noPlace)
  assert.match((await mcp({ feature: 'voice', asked: true })).text, noPlace)
  assert.match((await mcp({ feature: 'radio', asked: true })).text, noPlace)
})

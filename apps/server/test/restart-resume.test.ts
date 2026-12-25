import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { conversations, messageDeliveries, openDatabase, projects, restartResumes, runMigrations, users, userSettings } from '@sillage/db'
import { ACP_SESSION_NOTICE, DEFAULT_CLAUDE_CONFIG, pullRequestWakeHeader, RESTART_RESUMED_NOTICE } from '@sillage/protocol'
import { EventLog } from '../src/events/event-log.js'
import { instanceCapabilities } from '../src/instance/profile.js'
import { beginServerRun, markOrderlyStop, type PreviousRun } from '../src/restart-resume/cuts.js'
import { RestartResumeService, restartResumeText } from '../src/restart-resume/service.js'
import { closeInterruptedTurn, recoverInterrupted } from '../src/sessions/session-journal.js'
import { acpSessions, GOOSE } from './acp-session-support.js'

/** The pass a request asks for runs right after it. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

/** Sessions a restart cut: which resume, which wait for their owner, and what stops a crash loop. */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-restart-resume-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Nimbus', workspacePath: dir, ownerId: 'owner', visibility: 'shared', createdAt: 1 }).run()
  const add = (id: string, extra: Partial<typeof conversations.$inferInsert> = {}) =>
    db.insert(conversations).values({ id, projectId: 'project', userId: 'owner', title: id, agent: 'claude', agentSessionId: `native-${id}`, config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), status: 'running', createdAt: 1, updatedAt: 1, ...extra }).run()

  const log = new EventLog(db)
  const sent: Array<{ to: string; text: string }> = []
  const refuse = new Set<string>()
  const setStatus = (id: string, status: 'running' | 'idle' | 'interrupted' | 'awaiting_input') => db.update(conversations).set({ status }).where(eq(conversations.id, id)).run()
  const says = (id: string, text: string) => log.append(id, { type: 'message.completed', messageId: randomUUID(), role: 'user', blocks: [{ type: 'text', text }], parentToolCallId: null })
  const sessions = {
    sendMessage: async (to: string, _id: string, text: string) => {
      if (refuse.has(to)) throw new Error('refused')
      sent.push({ to, text })
      says(to, text)
      setStatus(to, 'running')
    },
  }
  let current: RestartResumeService | null = null
  t.after(() => current?.stop())
  /** The next server: recovery then the service, as `composition.ts` orders them. */
  const boot = async (previous: Partial<PreviousRun> = {}, profile: 'server' | 'desktop' = 'server') => {
    await current?.stop()
    recoverInterrupted(db, log)
    current = new RestartResumeService(db, log, sessions, { listsChanged: () => {} }, instanceCapabilities(profile), { crashed: false, crashLoop: false, ...previous })
    current.start()
    return current
  }
  const last = (id: string) => db.select().from(restartResumes).where(eq(restartResumes.conversationId, id)).all().at(-1)
  return { db, log, add, sent, refuse, setStatus, says, boot, last }
}

test('sessions cut by a crash or by an orderly stop resume a few at a time, told what they lost', async (t) => {
  const h = await harness(t)
  for (const id of ['a', 'b', 'c']) h.add(id)
  // An orderly stop closes the turn itself: the next recovery finds nothing running.
  closeInterruptedTurn(h.db, h.log, 'a', 'stopped', false)
  h.setStatus('b', 'awaiting_input')
  h.add('calm', { status: 'idle' })
  const service = await h.boot()
  assert.deepEqual(service.list('owner').map((entry) => entry.status), ['scheduled', 'scheduled', 'scheduled'])
  assert.equal(h.sent.length, 0, 'the start settles first')

  await service.tick()
  assert.equal(h.sent.length, 2, 'never all the CLIs at once')
  await service.tick()
  await service.tick()
  assert.deepEqual(h.sent.map((entry) => entry.to).sort(), ['a', 'b', 'c'])
  assert.equal(h.sent.find((entry) => entry.to === 'a')!.text, restartResumeText(false))
  assert.match(h.sent.find((entry) => entry.to === 'b')!.text, /neither approved nor refused/)
  assert.ok(h.log.read('a', 0, 100).some(({ event }) => event.type === 'agent.notice' && event.code === RESTART_RESUMED_NOTICE))
  assert.deepEqual(service.list('owner'), [])
})

test('what something else answers for is left alone', async (t) => {
  const h = await harness(t)
  h.add('run', { scheduleId: 'task' })
  h.add('bench', { benchmarkId: 'bench' })
  h.add('api', { createdByTokenId: 'token' })
  h.add('archived', { archivedAt: 5 })
  h.add('fresh', { agentSessionId: null })
  h.add('unsent')
  h.db.insert(messageDeliveries).values({ conversationId: 'unsent', clientMessageId: 'm', queueId: 'q', fingerprint: 'send:x', visible: false, state: 'preparing', payload: '{"text":"hi","attachments":[]}', createdAt: 1 } as typeof messageDeliveries.$inferInsert).run()
  const service = await h.boot()
  await service.tick()
  assert.equal(h.sent.length, 0)
  for (const id of ['run', 'bench', 'api', 'archived', 'fresh', 'unsent']) assert.equal(h.last(id)!.status, 'skipped', id)
})

test('a cut session a newer version saved is left as it is, for that version to decide', async (t) => {
  const h = await harness(t)
  const unreadable = ['cut', 'scheduled', 'offered']
  for (const id of unreadable) h.add(id, { config: '{"agent":"claude","model":7}' })
  h.add('good')
  await h.boot()
  const written = () => unreadable.map((id) => h.log.read(id, 0, 100).length)
  const before = written()
  // The newer version had already decided these two, and was replaced before it resumed them.
  h.db.update(restartResumes).set({ status: 'scheduled' }).where(eq(restartResumes.conversationId, 'scheduled')).run()
  h.db.update(restartResumes).set({ status: 'offered', reason: 'manual' }).where(eq(restartResumes.conversationId, 'offered')).run()
  const offer = h.last('offered')
  const service = await h.boot()
  await service.tick()
  // Its owner is offered nothing this version could not do, by name or among all.
  assert.deepEqual(service.list('owner'), [])
  service.request('owner')
  service.request('owner', ['offered'])
  await settled()
  service.dismiss('owner')
  assert.deepEqual(h.sent.map((entry) => entry.to), ['good'])
  assert.deepEqual([h.last('cut')!.status, h.last('scheduled')!.status, h.last('offered'), written()], ['cut', 'cut', offer, before])

  // That version is back.
  h.setStatus('good', 'idle')
  h.db.update(conversations).set({ config: JSON.stringify(DEFAULT_CLAUDE_CONFIG) }).run()
  const back = await h.boot()
  await back.tick()
  assert.deepEqual(h.sent.map((entry) => entry.to), ['good', 'cut', 'scheduled'])
  assert.deepEqual(back.list('owner').map((entry) => entry.conversationId), ['offered'])
})

test('after a crash a session resumes once until someone writes; an orderly restart has no such limit', async (t) => {
  const h = await harness(t)
  h.add('a')
  await (await h.boot({ crashed: true })).tick()
  assert.equal(h.sent.length, 1)

  // The resumed turn is cut by another crash.
  let service = await h.boot({ crashed: true })
  await service.tick()
  assert.equal(h.sent.length, 1)
  assert.equal(service.list('owner')[0]!.reason, 'already_resumed')

  // Its owner resumes it by hand; a pull request watch waking it is not someone writing.
  service.request('owner', ['a'])
  await settled()
  assert.equal(h.sent.length, 2)
  h.says('a', `${pullRequestWakeHeader('https://github.com/a/b/pull/1', ['failed'])}\n\nchecks failed`)
  service = await h.boot({ crashed: true })
  assert.equal(service.list('owner')[0]!.reason, 'already_resumed')

  // Someone writes: the offer goes, and a later crash may resume the session again.
  h.says('a', 'carry on')
  assert.deepEqual(service.list('owner'), [])
  h.setStatus('a', 'running')
  service = await h.boot({ crashed: true })
  await service.tick()
  assert.equal(h.sent.length, 3)

  for (const count of [4, 5]) {
    service = await h.boot()
    await service.tick()
    assert.equal(h.sent.length, count, 'deployed twice in a night, resumed twice')
  }
})

test('a crash loop, Desktop and a switched-off feature offer instead of resuming', async (t) => {
  const h = await harness(t)
  h.add('a')
  h.add('b')
  let service = await h.boot({ crashed: true, crashLoop: true })
  await service.tick()
  assert.equal(h.sent.length, 0)
  assert.deepEqual(service.list('owner').map((entry) => entry.reason), ['crash_loop', 'crash_loop'])
  // Only the owner sees, resumes or dismisses them.
  assert.deepEqual(service.list('other'), [])
  service.request('other')
  service.dismiss('other')
  assert.equal(service.list('owner').length, 2)
  assert.deepEqual(service.dismiss('owner', ['a']).map((entry) => entry.conversationId), ['b'])
  service.request('owner')
  await settled()
  assert.deepEqual(h.sent.map((entry) => entry.to), ['b'])

  service = await h.boot({}, 'desktop')
  assert.deepEqual(service.list('owner').map((entry) => [entry.conversationId, entry.reason]), [['b', 'manual']])

  h.db.insert(userSettings).values({ userId: 'owner', data: JSON.stringify({ features: { restartResume: false } }) }).run()
  h.setStatus('b', 'running')
  service = await h.boot()
  assert.equal(service.list('owner')[0]!.reason, 'manual')
})

test('a session that cannot be resumed is offered; one still scheduled when the server stops waits for the next', async (t) => {
  const h = await harness(t)
  h.add('a')
  h.add('b')
  h.refuse.add('a')
  let service = await h.boot()
  // Stopped before any pass.
  service = await h.boot()
  assert.deepEqual(service.list('owner').map((entry) => entry.status), ['scheduled', 'scheduled'])
  await service.tick()
  assert.deepEqual(h.sent.map((entry) => entry.to), ['b'])
  assert.deepEqual(service.list('owner').map((entry) => [entry.conversationId, entry.reason]), [['a', 'failed']])
})

test('a crash is told from an orderly stop, and two within half an hour make a loop', async (t) => {
  const { db } = await harness(t)
  const minute = 60_000
  assert.deepEqual(beginServerRun(db, 0), { crashed: false, crashLoop: false }, 'the first start after an update knows nothing')
  markOrderlyStop(db)
  assert.deepEqual(beginServerRun(db, minute), { crashed: false, crashLoop: false })
  assert.deepEqual(beginServerRun(db, 2 * minute), { crashed: true, crashLoop: false })
  assert.deepEqual(beginServerRun(db, 3 * minute), { crashed: true, crashLoop: true })
  markOrderlyStop(db)
  assert.deepEqual(beginServerRun(db, 4 * minute), { crashed: false, crashLoop: false }, 'asked for: resume')
  assert.deepEqual(beginServerRun(db, 60 * minute), { crashed: true, crashLoop: false }, 'old crashes are forgotten')
})

/** A session of « Goose », an added agent, that a restart cuts. */
async function cutGoose(t: TestContext, scenario: object) {
  const h = await acpSessions(t)
  await h.add(await h.launch(scenario))
  h.converse('c')
  await h.say('c', 'Paint it beige')
  const texts = () => h.journal('c').flatMap((event) => (event.type === 'message.completed' && event.role === 'user' ? event.blocks : [])).map((block) => (block.type === 'text' ? block.text : ''))
  const resumed = () => h.journal('c').some((event) => event.type === 'agent.notice' && event.code === RESTART_RESUMED_NOTICE)
  /** The next server, once its agent left with the former one. */
  const boot = async () => {
    await h.sessions.releaseRunner('c')
    h.db.update(conversations).set({ status: 'running' }).run()
    recoverInterrupted(h.db, h.log)
    const service = new RestartResumeService(h.db, h.log, h.sessions, { listsChanged: () => {} }, instanceCapabilities('server'), { crashed: false, crashLoop: false })
    t.after(() => service.stop())
    service.start()
    await service.tick()
    return service
  }
  return { ...h, texts, resumed, boot }
}
type CutGoose = Awaited<ReturnType<typeof cutGoose>>
const LOADS = { initialize: { agentCapabilities: { loadSession: true } } }
const offers = (service: RestartResumeService) => service.list('owner').map(({ status, reason }) => [status, reason])

for (const [what, change] of Object.entries<(h: CutGoose) => unknown>({
  'turned off': (h) => h.agents.update(GOOSE, { enabled: false }),
  removed: async (h) => { await h.sessions.releaseRunner('c'); await h.agents.remove(GOOSE) },
  'not installed': async (h) => h.agents.update(GOOSE, { launch: { ...await h.launch(LOADS), command: 'goose-that-is-not-there' } }),
  'missing a secret': async (h) => {
    h.secrets.put('ACP_GOOSE_KEY', 'k-0123')
    h.agents.update(GOOSE, { launch: await h.launch(LOADS, { env: { KEY: '{{secret.ACP_GOOSE_KEY}}' } }) })
    h.secrets.delete('ACP_GOOSE_KEY')
  },
  'signed out': async (h) => {
    await h.sessions.releaseRunner('c')
    await h.launch({ ...LOADS, signIn: { variable: 'NONE', error: { code: -32000, message: 'Authentication required' } } })
    await h.say('c', 'Then the ceiling')
  },
})) {
  test(`a cut session of an added agent ${what} is offered, and offered again when its owner asks`, async (t) => {
    const h = await cutGoose(t, LOADS)
    await change(h)
    const said = h.texts()
    const service = await h.boot()
    assert.deepEqual(offers(service), [['offered', 'agent_unavailable']])
    service.request('owner', ['c'])
    await service.tick()
    assert.deepEqual(offers(service), [['offered', 'agent_unavailable']])
    assert.deepEqual([h.texts(), h.resumed()], [said, false], 'nothing is said in the conversation')
  })
}

test('a cut session of an added agent resumes as the others do, and one it cannot reopen only when its owner asks', async (t) => {
  const reopens = await cutGoose(t, LOADS)
  assert.deepEqual(offers(await reopens.boot()), [])
  assert.deepEqual([reopens.texts().length, reopens.resumed()], [2, true])
  await reopens.until(() => reopens.row('c').status === 'idle', 'the end of the turn')

  const h = await cutGoose(t, {})
  const service = await h.boot()
  assert.deepEqual(offers(service), [['offered', 'conversation_resent']])
  assert.deepEqual([h.texts().length, h.resumed()], [1, false])
  service.request('owner', ['c'])
  await service.tick()
  assert.deepEqual(offers(service), [])
  assert.deepEqual([h.texts().length, h.resumed()], [2, true])
  await h.until(() => h.row('c').status === 'idle', 'the end of the turn')
  assert.equal(h.journal('c').filter((event) => event.type === 'agent.notice' && event.code === ACP_SESSION_NOTICE).length, 1)
})

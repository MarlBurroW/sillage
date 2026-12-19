import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, openDatabase, runMigrations, users } from '@sillage/db'
import { AUTO_REVIEW_ALLOWED_NOTICE, AUTO_REVIEW_DENIED_NOTICE, defaultConfigFor } from '@sillage/protocol'
import { loadConfig } from '../src/config.js'
import { createPersonalWorkspace } from '../src/conversations/personal-workspaces.js'
import { EventLog } from '../src/events/event-log.js'
import { DomainError } from '../src/http/errors.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

/** Allowing an action Codex's automatic review denied (card 273): once, on the thread it came from, then a retry. */

async function harness(t: TestContext, { agentSessionId = 'thread-1', allows = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'sillage-auto-review-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'user', username: 'user', displayName: 'User', passwordHash: '', createdAt: 1 }).run()
  const workspace = createPersonalWorkspace(db, root, 'user', 'Test')
  db.insert(conversations).values({
    id: 'c', userId: 'user', workspaceId: workspace.id, title: 'Test', status: 'idle', agent: 'codex',
    config: JSON.stringify(defaultConfigFor('codex')), agentSessionId, createdAt: 1, updatedAt: 1,
  }).run()
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory') }
  const allowed: unknown[] = []
  const sent: string[] = []
  const adapter = fakeAdapter('codex', config.paths.agents, (ctx) => fakeRunner(ctx, {
    async allowDeniedAction(details) {
      allowed.push(details)
      return allows
    },
    async send(text) { sent.push(text); ctx.setStatus('running') },
  }))
  const log = new EventLog(db)
  const sessions = makeSessionManager({ db, log, config, adapters: [adapter] })
  t.after(async () => { await sessions.stopAll(); sqlite.close(); await rm(root, { recursive: true, force: true }) })
  const details = { reviewId: 'r1', threadId: 'thread-1', turnId: 'u1', startedAtMs: 1, action: { type: 'command', command: 'rm -rf /x', cwd: '/w' } }
  log.append('c', { type: 'agent.notice', id: 'auto-review-r1', code: AUTO_REVIEW_DENIED_NOTICE, message: 'Denied', level: 'warning', details })
  const settled = async () => { for (let i = 0; i < 100 && sent.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10)) }
  return { sessions, log, allowed, sent, details, settled }
}

const rejectsWith = (code: string) => (err: unknown) => err instanceof DomainError && err.code === code

test('allowing a denial resumes the session, hands the notice to the CLI once, and asks the agent to retry', async (t) => {
  const h = await harness(t)
  await h.sessions.allowDeniedAction('c', 'r1')
  await h.settled()
  assert.deepEqual(h.allowed, [h.details])
  const allowedNotices = h.log.read('c', 0, 100).filter(({ event }) => event.type === 'agent.notice' && event.code === AUTO_REVIEW_ALLOWED_NOTICE)
  assert.equal(allowedNotices.length, 1)
  assert.equal(h.sent.length, 1)
  assert.match(h.sent[0]!, /allowed the action the automatic review denied/)

  await assert.rejects(h.sessions.allowDeniedAction('c', 'r1'), rejectsWith('auto_review_already_allowed'))
  assert.equal(h.allowed.length, 1)
})

test('a denial from another thread, an unknown review or a CLI refusal allows nothing', async (t) => {
  const moved = await harness(t, { agentSessionId: 'thread-2' })
  await assert.rejects(moved.sessions.allowDeniedAction('c', 'r1'), rejectsWith('auto_review_thread_changed'))
  await assert.rejects(moved.sessions.allowDeniedAction('c', 'nope'), rejectsWith('auto_review_denial_not_found'))
  assert.equal(moved.allowed.length, 0)

  const refused = await harness(t, { allows: false })
  await assert.rejects(refused.sessions.allowDeniedAction('c', 'r1'), rejectsWith('auto_review_allow_unsupported'))
  assert.equal(refused.log.read('c', 0, 100).some(({ event }) => event.type === 'agent.notice' && event.code === AUTO_REVIEW_ALLOWED_NOTICE), false)
  assert.equal(refused.sent.length, 0)
})

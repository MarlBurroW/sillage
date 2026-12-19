import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, openDatabase, runMigrations, users } from '@sillage/db'
import { defaultConfigFor, type AgentKind } from '@sillage/protocol'
import { createAgentRegistry } from '../src/agents/registry.js'
import type { RunnerContext, SideQuestionOptions } from '../src/agents/types.js'
import { sideQuestionPrompt } from '../src/agents/side-question.js'
import { loadConfig } from '../src/config.js'
import { createPersonalWorkspace } from '../src/conversations/personal-workspaces.js'
import { EventLog } from '../src/events/event-log.js'
import { DomainError } from '../src/http/errors.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

/** Side questions (card 240): answered by the session's CLI, with nothing written to its journal. */

async function harness(
  t: TestContext,
  { agent = 'codex', agentSessionId = 'native-1', answer = 'All good.', version = null }:
    { agent?: AgentKind; agentSessionId?: string | null; answer?: string | null; version?: string | null } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'sillage-side-question-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'user', username: 'user', displayName: 'User', passwordHash: '', createdAt: 1 }).run()
  const workspace = createPersonalWorkspace(db, root, 'user', 'Test')
  db.insert(conversations).values({
    id: 'c', userId: 'user', workspaceId: workspace.id, title: 'Test', status: 'idle', agent,
    config: JSON.stringify(defaultConfigFor(agent)), agentSessionId, createdAt: 1, updatedAt: 1,
  }).run()
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory'), copilot: join(root, 'copilot') }
  const starts: RunnerContext[] = []
  const asked: { question: string; options: SideQuestionOptions }[] = []
  // The real adapter's capabilities, for the release the binary probe reports.
  const real = createAgentRegistry(config).adapter(agent)
  const adapter = fakeAdapter(agent, config.paths.agents, (ctx) => {
    starts.push(ctx)
    return fakeRunner(ctx, {
      async askSideQuestion(question, options) {
        asked.push({ question, options })
        return answer
      },
    })
  }, { version, capabilities: (installed) => real.capabilities(installed) })
  const log = new EventLog(db)
  const sessions = makeSessionManager({ db, log, config, adapters: [adapter] })
  t.after(async () => { await sessions.stopAll(); sqlite.close(); await rm(root, { recursive: true, force: true }) })
  return { sessions, log, starts, asked }
}

const rejectsWith = (code: string) => (err: unknown) => err instanceof DomainError && err.code === code

test('a cold session is resumed to answer, and its journal stays untouched', async (t) => {
  const h = await harness(t)
  const history = [{ question: 'Where are you?', answer: 'Tests.' }]
  const answer = await h.sessions.askSideQuestion('c', 'Why?', history, new AbortController().signal)
  assert.equal(answer, 'All good.')
  assert.equal(h.starts.length, 1, 'the CLI was started for the question')
  assert.deepEqual(h.asked.map((entry) => [entry.question, entry.options.history]), [['Why?', history]])
  assert.equal(h.log.read('c', 0, 100).length, 0, 'no message, no turn')

  // A warm runner answers without starting another CLI.
  await h.sessions.askSideQuestion('c', 'And now?', [], new AbortController().signal)
  assert.equal(h.starts.length, 1)
})

test('a CLI without side questions is refused before anything starts', async (t) => {
  const h = await harness(t, { agent: 'copilot' })
  await assert.rejects(h.sessions.askSideQuestion('c', 'Where are you?', [], new AbortController().signal), rejectsWith('side_question_unsupported'))
  assert.equal(h.starts.length, 0)
})

test('a session that never reached its CLI has no context to answer from', async (t) => {
  const h = await harness(t, { agentSessionId: null })
  await assert.rejects(h.sessions.askSideQuestion('c', 'Where are you?', [], new AbortController().signal), rejectsWith('side_question_unavailable'))
  assert.equal(h.starts.length, 0)
})

test('an installed release without side questions (OpenCode 1.x) is refused before anything starts', async (t) => {
  const h = await harness(t, { agent: 'opencode', version: '1.19.5' })
  await assert.rejects(h.sessions.askSideQuestion('c', 'Where are you?', [], new AbortController().signal), rejectsWith('side_question_unsupported'))
  assert.equal(h.starts.length, 0)
})

test('OpenCode 2.x answers', async (t) => {
  const h = await harness(t, { agent: 'opencode', version: '2.6.4' })
  assert.equal(await h.sessions.askSideQuestion('c', 'Where are you?', [], new AbortController().signal), 'All good.')
})

test('a runner that cannot answer after all is reported, not answered empty', async (t) => {
  const h = await harness(t, { agent: 'opencode', version: '2.6.4', answer: null })
  await assert.rejects(h.sessions.askSideQuestion('c', 'Where are you?', [], new AbortController().signal), rejectsWith('side_question_unavailable'))
})

test('Codex and OpenCode get the question framed, Grok carries only the earlier exchanges', () => {
  const framed = sideQuestionPrompt('Why this choice?', [{ question: 'Where are you?', answer: 'Writing tests.' }], true)
  assert.match(framed, /^<side_question>\n/)
  assert.match(framed, /Do not call any tool/)
  assert.match(framed, /Q: Where are you\?\nA: Writing tests\.\n\nQuestion: Why this choice\?\n<\/side_question>$/)

  assert.equal(sideQuestionPrompt('Where are you?', [], false), 'Where are you?')
  assert.equal(
    sideQuestionPrompt('Why?', [{ question: 'Where?', answer: 'Here.' }], false),
    'Earlier side exchanges, oldest first:\nQ: Where?\nA: Here.\n\nQuestion: Why?',
  )
})

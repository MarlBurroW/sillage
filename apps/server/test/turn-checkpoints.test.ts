import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { defaultConfigFor, type SillageEvent } from '@sillage/protocol'
import type { RunnerContext } from '../src/agents/types.js'
import { loadConfig } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import { captureProcessLogs } from './log-support.js'
import { foldJournal } from './property-support.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

/**
 * Which message a turn checkpoint belongs to, on a real SessionManager and a real repository: the
 * marker is journaled while the CLI starts, so only the message's ID in it says whose turn it is.
 * Isolated like `checkpoints.test.ts`: spawned git commands copy `process.env`.
 */
const isolation = mkdtempSync(join(tmpdir(), 'sillage-turn-checkpoints-'))
writeFileSync(join(isolation, 'gitconfig'), '')
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CONFIG_GLOBAL = join(isolation, 'gitconfig')
for (const name of ['EMAIL', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[name]
after(() => rmSync(isolation, { recursive: true, force: true }))

async function until(predicate: () => boolean, message?: string) {
  for (let i = 0; i < 800 && !predicate(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(predicate(), message)
}

const usage = { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }

/** One project conversation in a repository with turn checkpoints on, and a CLI the test scripts. */
function harness(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'sillage-turn-checkpoints-'))
  const repo = join(root, 'repo')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '-q')
  git('config', 'user.name', 'Tester')
  git('config', 'user.email', 'tester@example.com')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  git('add', '.')
  git('commit', '-q', '-m', 'init')

  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'user', username: 'user', displayName: 'User', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Test', workspacePath: repo, ownerId: 'user', visibility: 'private', turnCheckpoints: true, createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'c', projectId: 'project', userId: 'user', title: 'c', status: 'idle', agent: 'codex', config: JSON.stringify(defaultConfigFor('codex')), createdAt: 1, updatedAt: 1 }).run()
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory') }

  const cli = {
    ctx: null as RunnerContext | null,
    received: [] as string[],
    /** What the next start does before it returns. */
    start: (_ctx: RunnerContext): void | Promise<void> => {},
    /** What the next hand-over does instead of taking the message. */
    refuse: null as Error | null,
  }
  const adapter = fakeAdapter('codex', config.paths.agents, (ctx) => {
    cli.ctx = ctx
    return fakeRunner(ctx, {
      async start() { await cli.start(ctx) },
      async send(text) {
        if (cli.refuse) { const error = cli.refuse; cli.refuse = null; throw error }
        cli.received.push(text)
        ctx.setStatus('running')
      },
    })
  })
  const log = new EventLog(db)
  log.thread.stop()
  const sessions = makeSessionManager({ db, log, config, adapters: [adapter] })
  // The checkpoint warnings the failures below cause, kept out of the test output.
  captureProcessLogs(t)
  t.after(async () => {
    await sessions.stopAll()
    sqlite.close()
    rmSync(root, { recursive: true, force: true })
  })

  const events = (): SillageEvent[] => log.read('c', 0, 10_000).map((entry) => entry.event)
  const of = <T extends SillageEvent['type']>(type: T) => events().filter((event): event is Extract<SillageEvent, { type: T }> => event.type === type)
  const deliveries = (sessions as unknown as { pendingDeliveries: Map<string, unknown> }).pendingDeliveries
  /** The ID the thread knows the message by. */
  const messageOf = (text: string): string => {
    const message = of('message.completed').find((event) => event.role === 'user' && event.blocks.some((block) => block.type === 'text' && block.text === text))
    assert.ok(message, `no message "${text}" in the thread`)
    return message.messageId
  }
  const send = async (clientMessageId: string, text: string) => {
    await sessions.sendMessage('c', clientMessageId, text)
    await until(() => !deliveries.has('c'), `"${text}" was neither handed over nor given up`)
  }
  /** The CLI ends its turn; the after snapshot follows on its own. */
  const endTurn = async () => {
    const closed = of('checkpoint.completed').length
    const open = of('checkpoint.started').length
    cli.ctx!.emit({ type: 'turn.completed', stopReason: 'end_turn', ...usage })
    cli.ctx!.setStatus('idle')
    if (open > closed) await until(() => of('checkpoint.completed').length > closed, 'the checkpoint was never closed')
  }
  /** Checkpoint key → the message the thread shows it under. */
  const attached = () => new Map(foldJournal(log, 'c').checkpoints.map((checkpoint) => [checkpoint.key, checkpoint.openerId]))
  return { sessions, log, cli, events, of, messageOf, send, endTurn, attached, repo }
}

test('a checkpoint is attached to its own message whatever the CLI journals while it starts', async (t) => {
  const h = harness(t)
  // As Codex does on a cold start, between the message and the snapshot's marker.
  h.cli.start = (ctx) => {
    ctx.emit({ type: 'agent.notice', code: 'warning', message: 'starting', level: 'info' })
    ctx.emit({ type: 'session.started', agent: 'codex', agentSessionId: 's', model: 'm', cwd: h.repo, tools: [] })
  }
  await h.send('1', 'first')
  await h.endTurn()
  await h.send('2', 'second')
  await h.endTurn()

  const markers = h.of('checkpoint.started')
  assert.deepEqual(markers.map((marker) => marker.messageId), [h.messageOf('first'), h.messageOf('second')])
  // Read by position, the first marker follows a notice: it waited for the next message, and every
  // later checkpoint of the conversation sat one message too far.
  assert.deepEqual(h.attached(), new Map([[markers[0]!.key, h.messageOf('first')], [markers[1]!.key, h.messageOf('second')]]))
  assert.deepEqual(h.of('checkpoint.completed').map((event) => event.status), ['ready', 'ready'])
})

test('a message delivered again gets a checkpoint of its own, and the failed attempt closes its', async (t) => {
  const h = harness(t)
  h.cli.refuse = new Error('the CLI did not take it')
  await h.send('1', 'first')
  const [failed] = h.of('checkpoint.started')
  assert.ok(failed)
  // Left pending, the abandoned checkpoint stayed among what every page of the thread carries.
  assert.deepEqual(h.of('checkpoint.completed').map((event) => [event.key, event.status]), [[failed.key, 'failed']])

  await h.send('2', 'second')
  await h.endTurn()
  const held = h.of('message.queued').findLast((event) => event.recoveryToken)
  assert.ok(held?.recoveryToken)
  assert.equal(h.sessions.resumeQueued('c', held.queueId, held.recoveryToken), true)
  await until(() => h.cli.received.includes('first'), 'the message delivered again never reached the CLI')
  await h.endTurn()

  const markers = h.of('checkpoint.started')
  assert.deepEqual(markers.map((marker) => marker.messageId), [h.messageOf('first'), h.messageOf('second'), h.messageOf('first')])
  // Nothing is journaled for a message delivered again: far above its marker, it took the
  // snapshot of whichever message came next.
  const attached = h.attached()
  assert.equal(attached.get(markers[1]!.key), h.messageOf('second'))
  assert.equal(attached.get(markers[2]!.key), h.messageOf('first'))
  assert.equal(h.of('checkpoint.completed').find((event) => event.key === markers[2]!.key)?.status, 'ready')
})

test('a CLI start that fails before the snapshot is in leaves no checkpoint for the next turn to close', async (t) => {
  const h = harness(t)
  h.cli.start = () => { throw new Error('the CLI did not start') }
  await h.send('1', 'first')
  assert.ok(h.of('error').some((event) => event.code === 'send_failed'))
  // The snapshot was still being taken when the start failed: give it time to finish.
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.deepEqual(h.of('checkpoint.started'), [], 'a marker was journaled for a turn that never ran')

  h.cli.start = () => {}
  await h.send('2', 'second')
  await h.endTurn()
  // The first message's checkpoint used to stay open: the second got none, and its turn's changes
  // were filed under the message that never left.
  const markers = h.of('checkpoint.started')
  assert.deepEqual(markers.map((marker) => marker.messageId), [h.messageOf('second')])
  assert.deepEqual(h.of('checkpoint.completed').map((event) => [event.key, event.status]), [[markers[0]!.key, 'ready']])
})

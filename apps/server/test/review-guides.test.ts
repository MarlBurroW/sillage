import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { conversations, openDatabase, projects, reviewGuides, runMigrations, users } from '@sillage/db'
import {
  DEFAULT_CLAUDE_CONFIG, DEFAULT_CONFIGS, MAX_REVIEW_EXCERPT_LINES, agentConfigSchema, builtinAgentSchema, defaultConfigFor, type CheckpointFile, type SillageEvent,
} from '@sillage/protocol'
import type { AgentRegistry } from '../src/agents/registry.js'
import { captureSnapshot, checkpointRef, deleteCheckpoints, diffCheckpoint } from '../src/checkpoints.js'
import type { AppContext } from '../src/context.js'
import { DomainError } from '../src/errors.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerReviewGuideRoutes } from '../src/http/routes/review-guides.js'
import type { OutgoingNotification } from '../src/notifications/dispatcher.js'
import { deleteReviewRefs } from '../src/review-guides/change.js'
import { acceptGuide, clampExcerpt, numberedPatch, patchLines } from '../src/review-guides/guide.js'
import { REVIEW_TOOLS, isReviewWriter, reviewConfig, reviewToolDecision } from '../src/review-guides/policy.js'
import { ReviewGuideService } from '../src/review-guides/service.js'

const isolation = mkdtempSync(join(tmpdir(), 'sillage-review-isolation-'))
writeFileSync(join(isolation, 'gitconfig'), '')
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CONFIG_GLOBAL = join(isolation, 'gitconfig')
after(() => rmSync(isolation, { recursive: true, force: true }))

const TURN = '00000000-0000-4000-8000-000000000001'
const PATCH = [
  'diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts',
  '@@ -1,3 +1,4 @@', ' one', '-two', '+TWO', '+more', ' three',
  '@@ -40 +41,0 @@', '-gone', '',
].join('\n')
const file = (path: string): CheckpointFile => ({ path, oldPath: null, kind: 'modified', added: 1, removed: 1 })

test('the reader sees each line with the number it must cite', () => {
  assert.equal(numberedPatch(PATCH), [
    '@@ -1,3 +1,4 @@', '    1   one', '    2 - two', '    2 + TWO', '    3 + more', '    4   three', '@@ -40 +41,0 @@', '   40 - gone',
  ].join('\n'))
  assert.deepEqual(patchLines(PATCH), { new: [{ start: 1, end: 4 }], old: [{ start: 1, end: 3 }, { start: 40, end: 40 }] })
})

test('excerpts are bounded to lines the diff shows', () => {
  const lines = { new: [{ start: 10, end: 200 }], old: [{ start: 5, end: 5 }] }
  assert.deepEqual(clampExcerpt({ path: 'a', start: 1, end: 12, side: 'new' }, lines), { path: 'a', start: 10, end: 12, side: 'new' })
  assert.deepEqual(clampExcerpt({ path: 'a', start: 14, end: 12, side: 'new' }, lines), { path: 'a', start: 12, end: 14, side: 'new' })
  assert.equal(clampExcerpt({ path: 'a', start: 10, end: 200, side: 'new' }, lines)?.end, 10 + MAX_REVIEW_EXCERPT_LINES - 1)
  assert.equal(clampExcerpt({ path: 'a', start: 300, end: 301, side: 'new' }, lines), null)
})

test('a guide with a wrong reference is sent back, and a forgotten file is never hidden', async () => {
  const linesOf = () => Promise.resolve(patchLines(PATCH))
  const step = { title: 'Core', summary: 'Why.' }
  await assert.rejects(
    acceptGuide({ steps: [{ ...step, excerpts: [{ path: 'a.ts', start: 90, end: 91 }, { path: 'nope.ts', start: 1, end: 1 }], files: ['other.ts'] }] }, [file('a.ts')], linesOf),
    (err) => err instanceof DomainError && /90-91/.test(err.message) && /nope\.ts/.test(err.message) && /other\.ts/.test(err.message),
  )
  const steps = await acceptGuide({ steps: [{ ...step, excerpts: [{ path: 'a.ts', start: 2, end: 2 }], files: ['a.ts'] }] }, [file('a.ts'), file('b.ts')], linesOf)
  assert.equal(steps.length, 2)
  assert.deepEqual(steps[0]!.files, [])
  assert.deepEqual([steps[1]!.rest, steps[1]!.files], [true, ['b.ts']])
})

test('the reader cannot act on any of the six CLIs, only use its two tools', () => {
  for (const agent of builtinAgentSchema.options) {
    const config = DEFAULT_CONFIGS[agent]
    const reading = reviewConfig(config)
    assert.deepEqual(agentConfigSchema.parse(reading), reading, agent)
    assert.deepEqual([reading.mcpServers, reading.sillageMcp], [[], true], agent)
    if (reading.agent === 'claude') assert.equal(reading.permissionMode, 'manual')
    if (reading.agent === 'codex') assert.equal(reading.sandbox, 'read-only')
  }
  for (const name of ['mcp__sillage__publish_review_guide', 'mcp__sillage__read_review_change']) assert.equal(reviewToolDecision(name).decision, 'allowed')
  for (const name of ['Bash', 'Edit', 'mcp__sillage__start_session', 'publish_review_guide_x']) assert.equal(reviewToolDecision(name).decision, 'denied')
})

function setup(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sillage-review-')))
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'config', 'user.email', 'test@example.org')
  writeFileSync(join(repo, 'a.ts'), 'one\ntwo\nthree\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'Initial')
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['user', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Nimbus', workspacePath: repo, ownerId: 'user', visibility: 'shared', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'source', projectId: 'p', userId: 'user', agent: 'claude', title: 'Bug fix', status: 'idle',
    config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1,
  }).run()

  const log = new EventLog(db)
  const events = new AppEvents()
  const sent: { id: string; text: string; reading: boolean }[] = []
  const notifications: OutgoingNotification[] = []
  const state = { refuse: false }
  const ctx = { db, config: { mcp: { sillageServer: true } } } as unknown as AppContext
  const service = new ReviewGuideService(ctx, {
    log, events,
    registry: { adapter: () => ({ resolveDefaults: (config: unknown) => Promise.resolve(config) }) } as unknown as AgentRegistry,
    sessions: {
      sendMessage: (id: string, _clientMessageId: string, text: string) => {
        if (state.refuse) return Promise.reject(new Error('no CLI'))
        sent.push({ id, text, reading: isReviewWriter(db, id) })
        return Promise.resolve()
      },
      dropCheckpoints: () => Promise.resolve(),
      reloadConfig: () => Promise.resolve(),
    } as never,
    notifications: { dispatch: (_user: string, notification: OutgoingNotification) => { notifications.push(notification); return Promise.resolve() } } as never,
  })
  service.start()
  t.after(() => { service.stop(); sqlite.close(); rmSync(dir, { recursive: true, force: true }) })

  const say = (text: string, messageId: string = randomUUID()) =>
    log.append('source', { type: 'message.completed', messageId, role: 'user', blocks: [{ type: 'text', text }], parentToolCallId: null } as SillageEvent)
  /** The reader's turn ends the way the session manager reports it. */
  const rest = (writerId: string, event: SillageEvent) => {
    log.append(writerId, event)
    db.update(conversations).set({ status: 'idle', turnCount: 1 }).where(eq(conversations.id, writerId)).run()
    events.status({ conversationId: writerId, status: 'idle' } as never)
  }
  const create = (target: object, userId = 'user') => service.create('source', userId, { target, config: DEFAULT_CLAUDE_CONFIG, title: 'Guided review' } as never)
  const turn = async () => {
    say('Rename two', 'opener')
    log.append('source', { type: 'checkpoint.started', key: TURN, messageId: 'opener' })
    await captureSnapshot(repo, checkpointRef('source', TURN, 'before'))
    writeFileSync(join(repo, 'a.ts'), 'one\nTWO\nthree\n')
    writeFileSync(join(repo, 'b.ts'), 'new\n')
    await captureSnapshot(repo, checkpointRef('source', TURN, 'after'))
    const { files } = await diffCheckpoint(repo, 'source', TURN, [])
    log.append('source', { type: 'checkpoint.completed', key: TURN, status: 'ready', reason: null, files, truncated: false, excluded: 0 })
  }
  return { dir, repo, git, db, service, sent, notifications, state, say, rest, create, turn }
}

const done = { type: 'turn.completed', stopReason: 'end_turn', costUsd: 0, inputTokens: 1, outputTokens: 1 } as unknown as SillageEvent
const status = (code: number) => (err: unknown) => err instanceof DomainError && err.status === code

test('a turn is reviewed from its snapshot by a fresh session, then the reader is put away', async (t) => {
  const { repo, db, service, sent, notifications, rest, create, turn } = setup(t)
  await turn()
  const target = { scope: 'turn', turnKey: TURN }
  const guide = await create(target)
  assert.equal(guide.state, 'writing')
  assert.deepEqual(guide.files.map((entry) => entry.path).sort(), ['a.ts', 'b.ts'])
  assert.equal(sent[0]!.id, guide.writerId)
  assert.ok(sent[0]!.reading, 'the runner must know it only reads before its first message')
  assert.match(sent[0]!.text, /<request>\nRename two\n<\/request>/)
  await assert.rejects(create(target), status(409))

  // The files move on: the guide keeps reading the frozen change.
  writeFileSync(join(repo, 'a.ts'), 'something else\n')
  assert.match(await service.tool(guide.writerId!, 'read_review_change', {}), /a\.ts \(modified, \+1 -1\)/)
  assert.match(await service.tool(guide.writerId!, 'read_review_change', { path: 'a.ts' }), /2 \+ TWO/)
  await assert.rejects(service.tool(guide.writerId!, 'read_review_change', { path: '../secret' }), DomainError)
  await assert.rejects(service.tool('source', 'read_review_change', {}), DomainError)
  await assert.rejects(service.tool(guide.writerId!, 'publish_review_guide', { steps: [{ title: 'x', summary: 'y', excerpts: [{ path: 'a.ts', start: 99, end: 99 }] }] }), DomainError)
  assert.match(await service.tool(guide.writerId!, 'publish_review_guide', { steps: [{ title: 'Two', summary: 'Upper case.', excerpts: [{ path: 'a.ts', start: 2, end: 2 }] }] }), /1 changed file/)
  assert.equal(notifications.length, 1)
  assert.equal((notifications[0] as { conversationId: string }).conversationId, 'source')

  rest(guide.writerId!, done)
  const ready = await service.detail(guide.id, 'user')
  assert.deepEqual([ready.state, ready.steps.length, ready.stale], ['ready', 2, false])
  assert.ok(db.select().from(conversations).where(eq(conversations.id, guide.writerId!)).get()!.archivedAt)

  // Reading progress, then a new guide replaces the old one only once it is there.
  service.markRead(guide.id, 'user', [1, 0, 1, 9])
  assert.deepEqual(service.list('source', 'user')[0]!.read, [0, 1])
  const second = await create(target)
  assert.equal(service.list('source', 'user').length, 2)
  await service.tool(second.writerId!, 'publish_review_guide', { steps: [{ title: 'All', summary: 'Both.', files: ['a.ts', 'b.ts'] }] })
  assert.deepEqual(service.list('source', 'user').map((entry) => entry.id), [second.id])
})

test('an added agent is refused before anything is prepared: nobody can promise that it only reads', async (t) => {
  const { db, service, sent, turn } = setup(t)
  await turn()
  const app = Fastify()
  app.addHook('onRequest', async (request) => { request.user = db.select().from(users).where(eq(users.id, 'user')).get() })
  registerErrorHandler(app)
  registerReviewGuideRoutes(app, service)
  t.after(() => app.close())
  const ask = (config: object) => app.inject({
    method: 'POST', url: '/api/conversations/source/review-guides', payload: { target: { scope: 'turn', turnKey: TURN }, config, title: 'Guided review' },
  })

  const refused = await ask(defaultConfigFor('acp-goose'))
  assert.equal(refused.statusCode, 400)
  assert.deepEqual([refused.json().error.code, refused.json().error.params], ['agent_builtin_only', { agent: 'acp-goose' }])
  assert.deepEqual([db.select().from(reviewGuides).all(), db.select().from(conversations).all().length, sent], [[], 1, []])
  assert.equal((await ask(DEFAULT_CLAUDE_CONFIG)).statusCode, 201, 'the same request with a built-in one')
})

test('a branch is reviewed with its uncommitted files, and says when it moved', async (t) => {
  const { dir, repo, git, service, say, create } = setup(t)
  const tree = join(dir, 'tree')
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/x', tree)
  await assert.rejects(create({ scope: 'branch', path: tree }), status(400))
  writeFileSync(join(tree, 'a.ts'), 'one\nTWO\nthree\n')
  git(tree, 'commit', '-qam', 'Upper')
  writeFileSync(join(tree, 'draft.ts'), 'draft\n')
  // The default branch moving on is not part of the change.
  writeFileSync(join(repo, 'main.ts'), 'main\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Other work')
  say('Do the thing')
  await assert.rejects(create({ scope: 'branch', path: dir }), status(404))
  const guide = await create({ scope: 'branch', path: tree })
  assert.deepEqual([guide.branch, guide.base], ['feat/x', 'main'])
  assert.deepEqual(guide.files.map((entry) => entry.path).sort(), ['a.ts', 'draft.ts'])
  await service.tool(guide.writerId!, 'publish_review_guide', { steps: [{ title: 'All', summary: 'Both.', files: ['a.ts', 'draft.ts'] }] })
  assert.equal((await service.detail(guide.id, 'user')).stale, false)
  writeFileSync(join(tree, 'draft.ts'), 'changed\n')
  assert.equal((await service.detail(guide.id, 'user')).stale, true)
  // The tree is gone after a merge: its guide stays readable from the project's repository.
  // Archiving drops the conversation's checkpoints, and `git gc` what nothing points to anymore.
  await deleteCheckpoints(repo, 'source')
  git(repo, 'worktree', 'remove', '--force', tree)
  git(repo, 'gc', '-q', '--prune=now')
  assert.match((await service.fileDiff(guide.id, 'user', 'draft.ts')).patch, /\+draft/)

  await deleteReviewRefs(repo, 'source')
  assert.equal(git(repo, 'for-each-ref', 'refs/sillage'), '')
})

test('a reader that ends without a guide fails it, with the reason when it has one', async (t) => {
  const { db, service, state, rest, create, turn } = setup(t)
  await turn()
  const target = { scope: 'turn', turnKey: TURN }
  const silent = await create(target)
  rest(silent.writerId!, done)
  assert.deepEqual([service.list('source', 'user')[0]!.state, service.list('source', 'user')[0]!.error], ['failed', null])
  const broken = await create(target)
  rest(broken.writerId!, { type: 'error', code: 'limit', message: 'Usage limit reached', recoverable: false } as SillageEvent)
  assert.equal((await service.detail(broken.id, 'user')).error, 'Usage limit reached')

  // Deleted while Sillage was off: the next start does not leave it writing forever.
  const lost = await create(target)
  db.delete(conversations).where(eq(conversations.id, lost.writerId!)).run()
  service.stop()
  service.start()
  assert.deepEqual([(await service.detail(lost.id, 'user')).state, (await service.detail(lost.id, 'user')).writerId], ['failed', null])

  state.refuse = true
  const before = service.list('source', 'user').length
  await assert.rejects(create(target), /no CLI/)
  assert.equal(service.list('source', 'user').length, before)
  assert.equal(db.select().from(reviewGuides).where(eq(reviewGuides.state, 'writing')).all().length, 0)
})

test('project members follow a guide, its owner alone starts it and marks it', async (t) => {
  const { db, service, create, turn } = setup(t)
  await turn()
  const target = { scope: 'turn', turnKey: TURN }
  await assert.rejects(create(target, 'other'), status(403))
  const guide = await create(target)
  assert.equal(service.list('source', 'other').length, 1)
  assert.throws(() => service.markRead(guide.id, 'other', [0]), status(403))
  db.update(projects).set({ visibility: 'private' }).run()
  assert.throws(() => service.list('source', 'other'), status(404))
  await assert.rejects(service.fileDiff(guide.id, 'other', 'a.ts'), status(404))
})

test('the reader gets its two tools and no other, and no other session gets them', async (t) => {
  const { dir } = setup(t)
  const list = (env: Record<string, string>) => new Promise<string[]>((done, fail) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: join(dir, 'test.sqlite'), SILLAGE_MCP_PROJECT: 'p', SILLAGE_MCP_CONVERSATION: 'source', ...env },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
      if (!stdout.includes('\n')) return
      child.kill()
      done((JSON.parse(stdout).result.tools as { name: string }[]).map((tool) => tool.name))
    })
    child.on('error', fail)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n')
  })
  const [reader, session] = await Promise.all([list({ SILLAGE_MCP_REVIEW: '1' }), list({})])
  assert.deepEqual(reader.sort(), [...REVIEW_TOOLS].sort())
  assert.ok(session.includes('start_session'))
  for (const tool of REVIEW_TOOLS) assert.ok(!session.includes(tool), tool)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { conversations, projects } from '@sillage/db'
import { allowedMachineAccess, machineActionSchema, machineReplies, type MachineAction } from '@sillage/protocol'
import { approveAction, createAction, updateAction } from '../src/actions/actions.js'
import { machineFilesPair } from './machine-files-support.js'

const here = { action: 'actions', projectId: 'project', sessionId: 'session', worktreeId: null } as const
const list = { ...here, request: { kind: 'list' } } as const
type Op = Extract<MachineAction, { action: 'actions' }>['request']

test('actions require a dedicated writable grant, scoped action, conversation and explicit host approval', async t => {
  const { db, call, connect, runtime, plain, other } = await machineFilesPair(t)
  const key = await connect(true, false, ['actions'])
  const read = await connect(false, false, ['actions'])
  const approved = { kind: 'task', command: 'echo hello', label: 'Greet' } as const
  const proposed = createAction(db, runtime.events, here.projectId, approved, here.sessionId)
  db.insert(projects).values({ id: 'outside', ownerId: 'one', name: 'outside', visibility: 'private', workspacePath: other, createdAt: 1 }).run()
  const outside = createAction(db, runtime.events, 'outside', approved, null)
  const ask = async (request: Op) => machineReplies.actions.parse(await call({ ...here, request }, key)).result
  assert.deepEqual(allowedMachineAccess(['actions'], false, true), [])
  await assert.rejects(call(list, plain))
  await assert.rejects(call(list, read))
  await assert.rejects(call({ ...list, projectId: 'outside', sessionId: null }, key))
  await assert.rejects(call({ ...list, sessionId: 'another' }, key))
  const rows = await ask(list.request)
  assert.ok(rows.kind === 'list' && rows.rows.length === 1)
  const item = rows.rows[0]!
  assert.equal(item.status, 'proposed')
  assert.equal(item.id, proposed.id)
  assert.equal('agentConversationId' in item, false)
  const run = { kind: 'run', id: proposed.id, revision: item.revision } as const
  for (const extra of [{ command: 'hostname' }, { approved: true }, { cwd: '/tmp' }]) {
    assert.equal(machineActionSchema.safeParse({ ...here, request: { ...run, ...extra } }).success, false)
  }
  assert.deepEqual(await ask(run), { kind: 'error', code: 'review' })
  assert.deepEqual(await ask({ kind: 'output', id: outside.id }), { kind: 'error', code: 'changed' })
  assert.deepEqual(await ask({ ...run, id: outside.id }), { kind: 'error', code: 'changed' })
  approveAction(db, runtime.events, proposed)
  assert.deepEqual(await ask(run), { kind: 'error', code: 'changed' })
  assert.equal(runtime.terminals.latestForAction(here.projectId, proposed.id), null)
})

test('the click targets the reviewed command and worktree, cannot be replayed and returns only the latest terminal tail', async t => {
  const { db, call, connect, runtime, terminals, other } = await machineFilesPair(t)
  const key = await connect(true, false, ['actions'])
  const job = createAction(db, runtime.events, here.projectId, {
    label: 'Test', kind: 'task', command: 'echo linked > tried.txt && echo output-from-host',
  }, null)
  const ask = async (request: Op) => machineReplies.actions.parse(await call({ ...here, request }, key)).result
  const prepare = async () => {
    const rows = await ask(list.request)
    assert.ok(rows.kind === 'list')
    return { kind: 'run', id: job.id, revision: rows.rows[0]!.revision } as const
  }
  const changed = { kind: 'error', code: 'changed' }
  const before = await prepare()
  db.update(conversations).set({ worktreeId: 'tree' }).where(eq(conversations.id, here.sessionId)).run()
  assert.deepEqual(await ask(before), changed)
  const ready = await prepare()
  const result = await ask(ready)
  assert.ok(result.kind === 'run' && !result.alreadyRunning, JSON.stringify(result))
  const terminal = terminals.latestForAction(here.projectId, job.id)!
  await terminals.waitForExit(here.projectId, terminal.id, 5000)
  assert.equal((await readFile(join(other, 'tried.txt'), 'utf8')).trim(), 'linked')
  const output = await ask({ kind: 'output', id: job.id })
  assert.ok(output.kind === 'output' && output.source === 'terminal')
  assert.match(output.text, /output-from-host/)
  assert.equal(output.exitCode, 0)
  assert.equal(output.startedAt, result.startedAt)
  assert.equal('cwd' in output || 'terminalId' in output, false)
  assert.deepEqual(await ask(ready), changed)
  assert.deepEqual(await ask({ ...ready, kind: 'stop' }), changed)
  const stale = await prepare()
  updateAction(db, runtime.events, job, { command: 'echo updated' }, null)
  assert.deepEqual(await ask(stale), changed)
  assert.equal(terminals.latestForAction(here.projectId, job.id)?.id, terminal.id)
})

test('revoking approval while the host resolves the working directory prevents execution', async t => {
  const { call, db, runtime, connect } = await machineFilesPair(t)
  const key = await connect(true, false, ['actions'])
  const job = createAction(db, runtime.events, here.projectId, { label: 'Test', kind: 'task', command: 'echo original' }, null)
  const rows = machineReplies.actions.parse(await call(list, key)).result
  assert.ok(rows.kind === 'list')
  const run = { kind: 'run', id: job.id, revision: rows.rows[0]!.revision } as const
  const original = runtime.actions.run.bind(runtime.actions)
  runtime.actions.run = async (...args) => {
    const pending = original(...args)
    updateAction(db, runtime.events, job, { command: 'echo replaced' }, here.sessionId)
    return pending
  }
  assert.deepEqual(machineReplies.actions.parse(await call({ ...here, request: run }, key)).result, { kind: 'error', code: 'changed' })
  assert.equal(runtime.terminals.latestForAction(here.projectId, job.id), null)
})

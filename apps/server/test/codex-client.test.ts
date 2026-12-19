import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { join } from 'node:path'
import { CodexAppServerClient, CodexRpcError } from '../src/agents/codex/app-server-client.js'
import { fixture } from './codex-support.js'
import { killAfter, running, writtenPids } from './process-support.js'

test('handshake complet et erreurs RPC structurées', async (t) => {
  const files = await fixture(t)
  const client = new CodexAppServerClient(files)
  files.onClose(() => client.close())
  await client.initialize({ name: 'test', version: '1', title: null })
  await client.call('thread/start', {})
  const records = await files.records()
  assert.deepEqual(records.slice(0, 3).map((record) => record.method), ['initialize', 'initialized', 'thread/start'])
  await assert.rejects(client.callExperimental('fixture/error', {}), (error: unknown) =>
    error instanceof CodexRpcError && error.code === -32602 && error.message === 'Invalid fixture input')
})

test('ids RPC chaîne et numérique, annulation native sans réponse tardive', async (t) => {
  const files = await fixture(t)
  const ids: (string | number)[] = []
  let release: (value: unknown) => void = () => {}
  const client = new CodexAppServerClient({ ...files, onServerRequest: async (_method, _params, id) => {
    ids.push(id)
    return id === 'cancelled' ? new Promise((resolve) => { release = resolve }) : { answer: id }
  } })
  files.onClose(() => client.close())
  await client.initialize({ name: 'test', version: '1', title: null })
  await client.callExperimental('fixture/emit', { requests: [0, 'string-id', 'cancelled'].map((id) => ({ id, method: 'question', params: {} })) })
  await client.callExperimental('fixture/emit', { notifications: [{ method: 'serverRequest/resolved', params: { requestId: 'cancelled', threadId: 'root' } }] })
  release({ answer: 'late' })
  await client.callExperimental('fixture/emit', {}) // Barrier after writes.
  assert.deepEqual(ids, [0, 'string-id', 'cancelled'])
  const answers = (await files.records()).filter((record) => record.result)
  assert.deepEqual(answers.map((record) => record.id), [0, 'string-id'])
})

test('stdout non JSON ou null ne casse pas le transport', async (t) => {
  const files = await fixture(t)
  const client = new CodexAppServerClient(files)
  files.onClose(() => client.close())
  await client.initialize({ name: 'test', version: '1', title: null })
  await client.callExperimental('fixture/emit', { lines: ['a CLI diagnostic', 'null', '[]'] })
  await client.call('thread/start', {})
})

test('binaire absent : rejet immédiat et une seule notification de mort', async () => {
  let exits = 0
  const client = new CodexAppServerClient({ binary: '/nonexistent/sillage-codex-fixture', onExit: () => { exits++ } })
  await assert.rejects(client.initialize({ name: 'test', version: '1', title: null }), /ENOENT/)
  await setTimeout(0)
  assert.equal(exits, 1)
  client.close()
})

test('close resolves once the app-server is gone, SIGKILLed after the grace when it ignores SIGTERM', async (t) => {
  const files = await fixture(t)
  const polite = new CodexAppServerClient({ ...files, env: { ...process.env, FIXTURE_PID_FILE: join(files.cwd, 'polite.pid') } })
  await polite.initialize({ name: 'test', version: '1', title: null })
  const [first] = await writtenPids(files.cwd, ['polite.pid'])
  killAfter(t, first!)
  const asked = Date.now()
  await polite.close()
  assert.equal(running(first!), false)
  assert.ok(Date.now() - asked < 1000, 'an app-server that honours SIGTERM is not waited for longer')

  const stubborn = new CodexAppServerClient({
    ...files, stopGraceMs: 300,
    env: { ...process.env, FIXTURE_PID_FILE: join(files.cwd, 'stubborn.pid'), FIXTURE_IGNORE_SIGTERM: '1' },
  })
  await stubborn.initialize({ name: 'test', version: '1', title: null })
  const [pid] = await writtenPids(files.cwd, ['stubborn.pid'])
  killAfter(t, pid!)
  let refusedAt = 0
  const refused = assert.rejects(stubborn.call('thread/start', {}).finally(() => { refusedAt = Date.now() }), /fermé/)
  const closing = Date.now()
  await stubborn.close()
  assert.ok(Date.now() - closing >= 300, 'SIGKILL came only after the grace')
  assert.equal(running(pid!), false, 'the app-server outlived its close')
  // Calls in flight are refused at once, as before, not after the wait.
  await refused
  assert.ok(refusedAt - closing < 300)
})

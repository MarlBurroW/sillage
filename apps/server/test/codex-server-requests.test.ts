import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PendingInteractions } from '../src/agents/interactions.js'
import { CodexRpcError } from '../src/agents/codex/app-server-client.js'
import { CodexServerRequests } from '../src/agents/codex/server-requests.js'
import type { RunnerContext } from '../src/agents/types.js'
import { context } from './codex-support.js'

function requests(overrides: Partial<RunnerContext> = {}) {
  const state = context(overrides)
  const notices: string[] = []
  const interactions = new PendingInteractions(state.ctx, () => true)
  const handler = new CodexServerRequests(interactions, { threadId: 'root', notice: (code) => { notices.push(code) } })
  const expired = () => state.events.flatMap((event) => (event.type === 'permission.resolved' && event.decision === 'expired' ? [event.requestId] : []))
  const asked = () => state.events.flatMap((event) => (event.type === 'permission.requested' ? [event.requestId] : []))
  return { ...state, handler, interactions, notices, expired, asked }
}

const approval = (threadId: string | undefined, turnId: string | undefined) => ({
  ...(threadId ? { threadId } : {}), ...(turnId ? { turnId } : {}), itemId: 'cmd', command: 'make', cwd: '/work',
})

test('external Codex tool approvals use the same one-off decision on both RPC channels', async () => {
  let autonomous = false
  const f = requests({ autoPermission: (tool) => ({
    decision: autonomous || tool === 'sillage_builtin/read_instructions' ? 'allowed' : 'denied', scope: 'once', decidedBy: 'external',
  }) })
  const form = {
    threadId: 'root', mode: 'form', serverName: 'sillage_builtin', message: 'A translated message',
    _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'read_instructions' },
    requestedSchema: { type: 'object', properties: {} },
  }
  const elicit = (args: object) => f.handler.handle('mcpServer/elicitation/request', args, 'mcp')
  const accepted = { action: 'accept', content: {}, _meta: null }
  const declined = { action: 'decline', content: null, _meta: null }
  assert.deepEqual(await elicit(form), accepted)
  assert.deepEqual(await elicit({ ...form, serverName: 'external' }), declined)
  const write = { ...form, _meta: { ...form._meta, tool_name: 'write_memory' } }
  for (const allow of [false, true]) {
    autonomous = allow
    for (const type of ['commandExecution', 'fileChange']) {
      assert.deepEqual(await f.handler.handle(`item/${type}/requestApproval`, approval('root', 'turn'), 'cmd'),
        { decision: allow ? 'accept' : 'decline' })
      assert.ok(!f.handler.resolved('cmd'))
    }
    assert.deepEqual(await elicit(write), allow ? accepted : declined)
    assert.ok(!f.handler.resolved('mcp'))
  }
  assert.deepEqual(f.statuses, [])
  assert.deepEqual(f.events, [])
  assert.ok(!f.interactions.hasBlocking)
  // An ordinary server form (even with the same wording) and a sign-in URL keep their own flow.
  for (const args of [
    { ...form, _meta: null, message: 'Allow the sillage_builtin MCP server to run tool "read_instructions"?' },
    { ...form, requestedSchema: { type: 'object', properties: { text: { type: 'string' } } } },
    { ...form, requestedSchema: { type: 'object', properties: { custom: { type: 'unknown' } } } },
    { ...form, mode: 'url', url: 'https://example.test/authorize' },
  ]) {
    const reply = elicit(args)
    assert.ok(f.interactions.hasBlocking)
    assert.ok(f.handler.resolved('mcp'))
    assert.deepEqual(await reply, { action: 'cancel', content: null, _meta: null })
  }
  const manual = requests()
  const reply = manual.handler.handle('mcpServer/elicitation/request', write, 'manual')
  assert.ok(manual.interactions.hasBlocking)
  manual.handler.resolved('manual')
  await reply
})

test('a turn’s end expires its own requests and leaves a sub-agent’s waiting', async () => {
  const f = requests()
  const main = f.handler.handle('item/commandExecution/requestApproval', approval('root', 'turn-1'), 1)
  // No thread named: the main thread's, belonging to whichever of its turns ends first.
  const unscoped = f.handler.handle('item/commandExecution/requestApproval', approval(undefined, undefined), 2)
  void f.handler.handle('item/commandExecution/requestApproval', approval('child', 'child-turn'), 3)
  const [first, second, child] = f.asked()
  f.handler.expireTurn('root', 'turn-1')
  assert.deepEqual(f.expired(), [first, second])
  // Expiry answers Codex with a refusal: it has no "unanswered" variant.
  assert.deepEqual(await main, { decision: 'decline' })
  assert.deepEqual(await unscoped, { decision: 'decline' })
  assert.equal(f.interactions.hasBlocking, true)
  // Codex withdraws the sub-agent's request: only that prompt goes, once.
  assert.equal(f.handler.resolved(3), true)
  assert.equal(f.handler.resolved(3), false)
  assert.deepEqual(f.expired(), [first, second, child])
  assert.equal(f.interactions.hasBlocking, false)
})

test('an answered request no longer counts as waiting, and an unknown one is refused with a notice', async () => {
  const f = requests()
  const reply = f.handler.handle('item/commandExecution/requestApproval', approval('root', 'turn-1'), 'a')
  const [asked] = f.asked()
  assert.equal(f.interactions.resolvePermission(asked!, { decision: 'allowed', scope: 'session', decidedBy: 'test' }), true)
  assert.deepEqual(await reply, { decision: 'acceptForSession' })
  assert.equal(f.handler.resolved('a'), false)
  await assert.rejects(f.handler.handle('item/future/request', {}, 'b'), (error) => error instanceof CodexRpcError)
  assert.deepEqual(f.notices, ['codex_unsupported_request'])
})

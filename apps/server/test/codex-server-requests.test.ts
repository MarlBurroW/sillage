import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PendingInteractions } from '../src/agents/interactions.js'
import { CodexRpcError } from '../src/agents/codex/app-server-client.js'
import { CodexServerRequests } from '../src/agents/codex/server-requests.js'
import { context } from './codex-support.js'

function requests() {
  const state = context()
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

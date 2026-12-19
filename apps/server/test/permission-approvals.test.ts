import { test } from 'node:test'
import assert from 'node:assert/strict'
import { offeredApprovals, type PermissionOption, type SillageEvent } from '@sillage/protocol'
import { PendingInteractions, PERMISSION_SUGGESTIONS } from '../src/agents/interactions.js'
import type { PermissionDecision, RunnerContext } from '../src/agents/types.js'

const option = (id: string, scope: PermissionOption['scope'], behavior: PermissionOption['behavior']): PermissionOption => ({ id, label: id, scope, behavior })

test('a permission card offers only the approvals the CLI listed', () => {
  assert.deepEqual(offeredApprovals(PERMISSION_SUGGESTIONS), { once: true, session: true })
  // Claude on a file edit (2.1.353): only a mode switch is proposed, which the runner drops.
  assert.deepEqual(offeredApprovals([option('allow-once', 'once', 'allow'), option('deny', 'once', 'deny')]), { once: true, session: false })
  // An ACP CLI that only offers to always allow: no "once" button that would cancel the call.
  assert.deepEqual(offeredApprovals([option('always', 'session', 'allow'), option('no', 'once', 'deny')]), { once: false, session: true })
  // A journal without options still lets the user allow once.
  assert.deepEqual(offeredApprovals([]), { once: true, session: false })
  assert.deepEqual(offeredApprovals([option('reject', 'session', 'deny')]), { once: true, session: false })
})

test('a scope the request did not offer is recorded and applied as once', async () => {
  const events: SillageEvent[] = []
  const closed: PermissionDecision[] = []
  const interactions = new PendingInteractions({
    openPermissionRequest: () => `p${events.length}`,
    closePermissionRequest: (_id: string, decision: PermissionDecision) => closed.push(decision),
    setStatus() {},
    emit: (event: SillageEvent) => events.push(event),
  } as unknown as RunnerContext)

  const ask = (suggestions?: PermissionOption[]) => {
    let id = ''
    const answered = new Promise<PermissionDecision | null>((done) => { id = interactions.requestPermission({ toolName: 'Edit', input: {}, ...(suggestions ? { suggestions } : {}) }, done) })
    return { id, answered }
  }
  const session = { decision: 'allowed' as const, scope: 'session' as const, decidedBy: 'me' }

  const narrow = ask([option('allow-once', 'once', 'allow'), option('deny', 'once', 'deny')])
  assert.ok(interactions.resolvePermission(narrow.id, session))
  assert.equal((await narrow.answered)?.scope, 'once', 'the runner hears what it will apply')
  assert.equal(closed.at(-1)?.scope, 'once')
  const resolved = events.filter((event) => event.type === 'permission.resolved')
  assert.deepEqual(resolved.at(-1), { type: 'permission.resolved', requestId: narrow.id, decision: 'allowed', scope: 'once', decidedBy: 'me' })

  // Offered (the defaults include it): the session scope goes through untouched.
  const wide = ask()
  assert.ok(interactions.resolvePermission(wide.id, session))
  assert.equal((await wide.answered)?.scope, 'session')

  // A refusal is never rewritten.
  const refused = ask([option('allow-once', 'once', 'allow')])
  assert.ok(interactions.resolvePermission(refused.id, { decision: 'denied', scope: 'once', decidedBy: 'me' }))
  assert.equal((await refused.answered)?.decision, 'denied')
})

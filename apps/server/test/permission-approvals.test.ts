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
  const interactions = new PendingInteractions({
    setStatus() {},
    emit: (event: SillageEvent) => events.push(event),
  } as unknown as RunnerContext, () => true)

  const ask = (suggestions?: PermissionOption[]) => {
    let id = ''
    const answered = new Promise<PermissionDecision | null>((done) => { id = interactions.requestPermission({ toolName: 'Edit', input: {}, ...(suggestions ? { suggestions } : {}) }, done) })
    return { id, answered }
  }
  const session = { decision: 'allowed' as const, scope: 'session' as const, decidedBy: 'me' }

  const narrow = ask([option('allow-once', 'once', 'allow'), option('deny', 'once', 'deny')])
  assert.ok(interactions.resolvePermission(narrow.id, session))
  assert.equal((await narrow.answered)?.scope, 'once', 'the runner hears what it will apply')
  const resolved = events.filter((event) => event.type === 'permission.resolved')
  assert.deepEqual(resolved.at(-1), { type: 'permission.resolved', requestId: narrow.id, decision: 'allowed', scope: 'once', decidedBy: 'me' })

  // Offered (the defaults include it): the session scope goes through untouched.
  const wide = ask()
  assert.ok(interactions.resolvePermission(wide.id, session))
  assert.equal((await wide.answered)?.scope, 'session')

  // An API client may ask for good: where the CLI offers a session at most, that is what is recorded.
  const forGood = ask()
  assert.ok(interactions.resolvePermission(forGood.id, { ...session, scope: 'always' }))
  assert.equal((await forGood.answered)?.scope, 'session')

  // A refusal is never rewritten.
  const refused = ask([option('allow-once', 'once', 'allow')])
  assert.ok(interactions.resolvePermission(refused.id, { decision: 'denied', scope: 'once', decidedBy: 'me' }))
  assert.equal((await refused.answered)?.decision, 'denied')
})

test('a request with the choices of its agent takes one of them and nothing close to it', async () => {
  const events: SillageEvent[] = []
  const pending = (automatic?: PermissionDecision) => new PendingInteractions({
    setStatus() {}, emit: (event: SillageEvent) => events.push(event), autoPermission: () => automatic ?? null,
  } as unknown as RunnerContext, () => true)
  const answer = (more: Partial<PermissionDecision>): PermissionDecision => ({ decision: 'allowed', scope: 'once', decidedBy: 'me', ...more })
  const lasting = [option('project', 'always', 'allow'), option('user', 'always', 'allow')]
  const once = [option('once', 'once', 'allow'), option('no', 'once', 'deny')]
  const exact = (suggestions: PermissionOption[], automatic?: PermissionDecision) => {
    const interactions = pending(automatic)
    let id = ''
    const answered = new Promise<PermissionDecision | null>((done) => { id = interactions.requestPermission({ toolName: 'Edit', input: {}, exact: true, suggestions }, done) })
    return { answered, resolve: (given: Partial<PermissionDecision>) => interactions.resolvePermission(id, answer(given)) }
  }

  const request = exact([...lasting, ...once])
  // Neither a scope that is not offered, nor one that two choices have, nor a choice of the other side, nor an unknown one.
  for (const given of [{ scope: 'session' }, { scope: 'always' }, { option: 'no' }, { option: 'never-offered' }, { decision: 'denied', scope: 'always' }] as const) {
    assert.throws(() => request.resolve(given), { code: 'permission_choice_unavailable', status: 400, message: /Its choices: "project" \("project"\) · "user" \("user"\) · "once" \("once"\) · "no" \("no"\)\.$/ })
  }
  assert.ok(request.resolve({ option: 'user' }))
  assert.deepEqual(await request.answered, answer({ scope: 'always', option: 'user' }), 'with the scope it has, whatever was asked')
  assert.equal(request.resolve({}), false, 'answered once')

  const unsure = exact(lasting)
  assert.throws(() => unsure.resolve({}), { code: 'permission_choice_unavailable' }, 'allowing once is not allowing for good')
  assert.ok(unsure.resolve({ decision: 'denied' }))
  assert.deepEqual(await unsure.answered, answer({ decision: 'denied' }), 'refusing is always possible')
  assert.deepEqual(events.flatMap((event) => (event.type === 'permission.resolved' ? [[event.decision, event.scope, event.option]] : [])), [['allowed', 'always', 'user'], ['denied', 'once', undefined]])

  // A rule of the conversation answers in the same way, without a card.
  assert.deepEqual(await exact([...lasting, ...once], answer({})).answered, answer({ option: 'once' }))
  assert.equal(await exact(lasting, answer({})).answered, null)

  // The six keep their answers: an option means nothing to them.
  const interactions = pending()
  const builtin = new Promise<PermissionDecision | null>((done) => { interactions.resolvePermission(interactions.requestPermission({ toolName: 'Edit', input: {} }, done), answer({ option: 'allow-session' })) })
  assert.deepEqual(await builtin, answer({}))
})

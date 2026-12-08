import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AgentTabFilter } from '../src/browser/agent-filter.js'

const json = (value: object) => JSON.stringify(value)
const parsed = (texts: string[]) => texts.map((text) => JSON.parse(text) as Record<string, unknown>)
const page = (targetId: string, extra: object = {}) => ({ targetId, type: 'page', url: 'about:blank', title: '', attached: true, ...extra })
const attached = (sessionId: string, info: object, waitingForDebugger = false) => json({ method: 'Target.attachedToTarget', params: { sessionId, targetInfo: info, waitingForDebugger } })

test('pages open before the agent connects are hidden and their auto-attach undone', () => {
  const filter = new AgentTabFilter()
  const out = filter.fromBrowser(attached('S-user', page('T-user')))
  assert.deepEqual(out.toClient, [])
  assert.deepEqual(parsed(out.toBrowser).map((message) => message.method), ['Target.detachFromTarget'])
  // Its detach notice and anything else on that session never reach the agent.
  assert.deepEqual(filter.fromBrowser(json({ method: 'Target.detachedFromTarget', params: { sessionId: 'S-user', targetId: 'T-user' } })).toClient, [])
  assert.deepEqual(filter.fromBrowser(json({ method: 'Runtime.consoleAPICalled', sessionId: 'S-user', params: {} })).toClient, [])
  // Nor do the replies to the filter's own commands.
  const own = parsed(out.toBrowser)[0] as { id: number }
  assert.deepEqual(filter.fromBrowser(json({ id: own.id, result: {} })).toClient, [])
})

test('a page held for the debugger is resumed before being let go, or it would stay frozen for everyone', () => {
  const filter = new AgentTabFilter()
  const out = filter.fromBrowser(attached('S-other', page('T-other'), true))
  assert.deepEqual(parsed(out.toBrowser).map((message) => [message.method, message.sessionId ?? (message.params as { sessionId: string }).sessionId]), [
    ['Runtime.runIfWaitingForDebugger', 'S-other'],
    ['Target.detachFromTarget', 'S-other'],
  ])
})

test('the page the agent creates is its own, even when its attach event precedes the reply', () => {
  const filter = new AgentTabFilter()
  assert.deepEqual(filter.fromClient(json({ id: 7, method: 'Target.createTarget', params: { url: 'about:blank' } })).toBrowser.length, 1)
  const event = attached('S-mine', page('T-mine'), true)
  assert.deepEqual(filter.fromBrowser(event), { toClient: [], toBrowser: [] }, 'held until the reply names it')
  const reply = json({ id: 7, result: { targetId: 'T-mine' } })
  const out = filter.fromBrowser(reply)
  assert.deepEqual(out.toBrowser, [])
  assert.deepEqual(parsed(out.toClient), [JSON.parse(event), JSON.parse(reply)], 'event first, as Chromium sent it')
  assert.ok(filter.owned.has('T-mine'))
  // Its session traffic flows.
  const traffic = json({ method: 'Page.frameNavigated', sessionId: 'S-mine', params: {} })
  assert.deepEqual(filter.fromBrowser(traffic).toClient, [traffic])
})

test('a page someone else opens while the agent creates one is still hidden once the reply arrives', () => {
  const filter = new AgentTabFilter()
  filter.fromClient(json({ id: 1, method: 'Target.createTarget', params: { url: 'about:blank' } }))
  filter.fromBrowser(attached('S-other', page('T-other'), true))
  filter.fromBrowser(attached('S-mine', page('T-mine')))
  const out = filter.fromBrowser(json({ id: 1, result: { targetId: 'T-mine' } }))
  assert.deepEqual(parsed(out.toClient).map((message) => message.method ?? 'reply'), ['Target.attachedToTarget', 'reply'])
  assert.equal((parsed(out.toClient)[0]?.params as { sessionId: string }).sessionId, 'S-mine')
  assert.deepEqual(parsed(out.toBrowser).map((message) => message.method), ['Runtime.runIfWaitingForDebugger', 'Target.detachFromTarget'])
})

test('a popup opened from an agent page is the agent\'s; one opened from another page is not', () => {
  const filter = new AgentTabFilter()
  filter.fromClient(json({ id: 1, method: 'Target.createTarget', params: {} }))
  filter.fromBrowser(json({ id: 1, result: { targetId: 'T-mine' } }))
  const popup = attached('S-popup', page('T-popup', { openerId: 'T-mine' }))
  assert.deepEqual(filter.fromBrowser(popup).toClient, [popup])
  assert.ok(filter.owned.has('T-popup'))
  assert.deepEqual(filter.fromBrowser(attached('S-x', page('T-x', { openerId: 'T-user' }))).toClient, [])
})

test('target lists, events and commands only ever show the agent its own pages', () => {
  const filter = new AgentTabFilter()
  filter.fromBrowser(attached('S-user', page('T-user')))
  filter.fromClient(json({ id: 1, method: 'Target.createTarget', params: {} }))
  filter.fromBrowser(json({ id: 1, result: { targetId: 'T-mine' } }))

  filter.fromClient(json({ id: 2, method: 'Target.getTargets' }))
  const listed = parsed(filter.fromBrowser(json({ id: 2, result: { targetInfos: [page('T-user'), page('T-mine'), { targetId: 'B', type: 'browser' }] } })).toClient)
  assert.deepEqual(((listed[0]?.result as { targetInfos: { targetId: string }[] }).targetInfos).map((info) => info.targetId), ['T-mine', 'B'])

  assert.deepEqual(filter.fromBrowser(json({ method: 'Target.targetInfoChanged', params: { targetInfo: page('T-user', { url: 'https://example.com' }) } })).toClient, [])
  assert.deepEqual(filter.fromBrowser(json({ method: 'Target.targetDestroyed', params: { targetId: 'T-user' } })).toClient, [])
  const mine = json({ method: 'Target.targetDestroyed', params: { targetId: 'T-mine' } })
  assert.deepEqual(filter.fromBrowser(mine).toClient, [mine])
  assert.ok(!filter.owned.has('T-mine'))

  const refused = filter.fromClient(json({ id: 3, method: 'Target.closeTarget', params: { targetId: 'T-other' } }))
  assert.equal(refused.toBrowser.length, 1, 'a target never seen is left to Chromium to answer')
  filter.fromBrowser(attached('S-z', page('T-z')))
  const closing = filter.fromClient(json({ id: 4, method: 'Target.closeTarget', params: { targetId: 'T-z' } }))
  assert.deepEqual(closing.toBrowser, [])
  assert.match(closing.toClient[0] ?? '', /No target with given id found/)
})

test('service workers at browser level are not handed to the agent', () => {
  const filter = new AgentTabFilter()
  const out = filter.fromBrowser(attached('S-sw', { targetId: 'W', type: 'service_worker', url: 'https://x/sw.js', title: '', attached: true }, true))
  assert.deepEqual(out.toClient, [])
  assert.deepEqual(parsed(out.toBrowser).map((message) => message.method), ['Runtime.runIfWaitingForDebugger', 'Target.detachFromTarget'])
})

test('a page given to the agent (prepared for it from its conversation\'s panel) is its own; others stay hidden', () => {
  const given = new Set(['T-form'])
  const filter = new AgentTabFilter((targetId) => given.has(targetId))
  const form = attached('S-form', page('T-form', { url: 'https://example.com/form' }))
  assert.deepEqual(filter.fromBrowser(form), { toClient: [form], toBrowser: [] })
  assert.ok(filter.owned.has('T-form'))
  assert.deepEqual(filter.fromBrowser(attached('S-user', page('T-user'))).toClient, [], 'the person\'s other tab stays hidden')
  // Listed to the agent, the given page among its own.
  filter.fromClient(json({ id: 3, method: 'Target.getTargets' }))
  const listed = parsed(filter.fromBrowser(json({ id: 3, result: { targetInfos: [page('T-form'), page('T-user')] } })).toClient)[0] as { result: { targetInfos: { targetId: string }[] } }
  assert.deepEqual(listed.result.targetInfos.map((info) => info.targetId), ['T-form'])
})

test('the conversation learns each tab its agent gets by creating it or through a popup, and gives it the ones it owns (card #234)', () => {
  const claimed: string[] = []
  const owned = new Set(['T-prepared'])
  const filter = new AgentTabFilter((targetId) => owned.has(targetId), (targetId) => claimed.push(targetId))
  filter.fromClient(json({ id: 3, method: 'Target.createTarget', params: { url: 'about:blank' } }))
  filter.fromBrowser(json({ id: 3, result: { targetId: 'T-new' } }))
  filter.fromBrowser(attached('S-popup', page('T-popup', { openerId: 'T-new' })))
  // A tab the person prepared for the conversation reaches the agent, attached on its connection.
  assert.equal(filter.fromBrowser(attached('S-prepared', page('T-prepared'))).toClient.length, 1)
  assert.deepEqual(claimed, ['T-new', 'T-popup'], 'a tab it was given is the conversation\'s already')
})

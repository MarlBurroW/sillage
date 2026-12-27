import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { QueryClient, type QueryKey } from '@tanstack/react-query'
import type { ConversationDto, ConversationMetrics, ConversationStatus } from '@sillage/protocol'
import type { StatusUpdate } from '../src/lib/ws-client'
import { queryKeys } from '../src/lib/query-keys'
import { installSockets } from './helpers/fake-socket'
import { installTab } from './helpers/tab'

// The module reaches the socket client, which listens to the tab as it loads.
installSockets()
installTab()
mock.timers.enable({ apis: ['setTimeout', 'Date'] })

let loads = 0
/** A fresh copy of the status tables, fed with a list cache holding `listed` (none: not read yet). */
async function openFeed(listed?: string[]) {
  loads += 1
  const live = await import(`../src/lib/conversation-status.ts?load=${loads}`) as typeof import('../src/lib/conversation-status')
  const queryClient = new QueryClient()
  if (listed) queryClient.setQueryData(queryKeys.conversations.visible(), listed.map((id) => ({ id }) as ConversationDto))
  const reread: QueryKey[] = []
  queryClient.invalidateQueries = (async (filters?: { queryKey?: QueryKey }) => {
    reread.push(filters!.queryKey!)
  }) as QueryClient['invalidateQueries']
  let announced = 0
  live.subscribeStatus(() => { announced += 1 })
  return { live, feed: live.statusFeed(queryClient), reread, announced: () => announced }
}

const METRICS: ConversationMetrics = {
  turnCount: 3, journalBytes: 4_096, context: { usedTokens: 50_000, maxTokens: 200_000, autoCompactTokens: 167_000 },
  model: 'claude-opus-5-5', costUsd: 0.25, tokens: 60_000, statusChangedAt: 1_000, lastMessage: { role: 'assistant', text: 'Done.' },
}
const push = (conversationId: string, status: ConversationStatus, change: Partial<StatusUpdate> = {}): StatusUpdate => ({
  conversationId, status, warm: true, background: 0, loops: 0, lastNotableSeq: 7, metrics: METRICS, ...change,
})

test('the first status of a thread the lists lack rereads them; a listed one does not', async () => {
  const { feed, reread } = await openFeed(['c1'])
  feed.onStatus(push('c1', 'idle'))
  assert.deepEqual(reread, [])
  feed.onStatus(push('c9', 'idle'))
  // It may be a scheduled or benchmark run that just started.
  assert.deepEqual(reread, [queryKeys.conversations.root(), queryKeys.schedules.root(), queryKeys.benchmarks.root()])
  reread.length = 0
  feed.onStatus(push('c9', 'idle', { lastNotableSeq: 8 }))
  assert.deepEqual(reread, [], 'only its first status')

  const unread = await openFeed()
  unread.feed.onStatus(push('c9', 'idle'))
  assert.deepEqual(unread.reread, [], 'no list read yet: it will hold the thread')
})

test('a push that changes nothing is not announced, even as a new object', async () => {
  const { feed, announced } = await openFeed([])
  feed.onStatus(push('c1', 'idle'))
  feed.onStatus(push('c1', 'idle'))
  feed.onStatus(push('c1', 'idle', { metrics: structuredClone(METRICS) }))
  assert.equal(announced(), 1)
})

const CHANGES: [string, Partial<StatusUpdate>][] = [
  ['status', { status: 'interrupted' }],
  ['background work', { background: 1 }],
  ['loops', { loops: 2 }],
  ['latest notable event', { lastNotableSeq: 8 }],
  ...([
    ['turns', { turnCount: 4 }],
    ['journal size', { journalBytes: 8_192 }],
    ['context used', { context: { ...METRICS.context!, usedTokens: 60_000 } }],
    ['context window', { context: { ...METRICS.context!, maxTokens: 1_000_000 } }],
    ['compaction threshold', { context: { ...METRICS.context!, autoCompactTokens: 150_000 } }],
    ['no context', { context: null }],
    ['model', { model: 'claude-fable-5' }],
    ['cost', { costUsd: 0.5 }],
    ['tokens', { tokens: 70_000 }],
    ['status change', { statusChangedAt: 2_000 }],
    ['last author', { lastMessage: { role: 'user', text: 'Done.' } }],
    ['last message', { lastMessage: { role: 'assistant', text: 'Done again.' } }],
  ] satisfies [string, Partial<ConversationMetrics>][]).map(([name, metrics]): [string, Partial<StatusUpdate>] =>
    [`reading: ${name}`, { metrics: { ...METRICS, ...metrics } }]),
]

for (const [name, change] of CHANGES) {
  test(`a change of ${name} is announced`, async () => {
    const { feed, announced } = await openFeed([])
    feed.onStatus(push('c1', 'idle'))
    feed.onStatus(push('c1', 'idle', change))
    assert.equal(announced(), 2)
  })
}

test('a thread that stops working says when, and has what agents may have changed reread', async () => {
  const { live, feed, reread } = await openFeed(['c1'])
  mock.timers.setTime(5_000)
  feed.onStatus(push('c1', 'running'))
  assert.deepEqual([live.liveSettledAt('c1'), live.liveActivityAt('c1'), reread], [0, 5_000, []])

  mock.timers.setTime(9_000)
  feed.onStatus(push('c1', 'idle', { background: 1 }))
  assert.deepEqual([live.liveSettledAt('c1'), reread], [0, []], 'its background work still runs')

  mock.timers.setTime(12_000)
  feed.onStatus(push('c1', 'idle'))
  assert.deepEqual([live.liveSettledAt('c1'), live.liveActivityAt('c1')], [12_000, 12_000])
  assert.deepEqual(reread, [queryKeys.worktreeStatus.root(), queryKeys.cards.root(), queryKeys.cardTags.root()])

  feed.onStatus(push('c1', 'awaiting_input', { lastNotableSeq: 9 }))
  assert.equal(live.liveSettledAt('c1'), 0, 'busy again')
})

test('after a resync the lists are reread, and earlier pushes stand until they are', async () => {
  const { live, feed, reread, announced } = await openFeed(['c1', 'c2'])
  feed.onStatus(push('c1', 'running', { background: 2 }))
  feed.onStatus(push('c1', 'idle'))
  feed.onStatus(push('c2', 'running'))
  reread.length = 0
  feed.onResync()
  assert.deepEqual(reread, [queryKeys.projectFolders.root(), queryKeys.conversations.root(), queryKeys.restartResumes.root()])
  // The rows would otherwise go back to what the list said when it was last read.
  assert.deepEqual([live.liveStatus('c1'), live.liveStatus('c2'), announced()], ['idle', 'running', 3])
  // Pushed again since the connection is back: it says more than the list being read.
  feed.onStatus(push('c2', 'awaiting_input'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual([live.liveStatus('c1'), live.liveBackground('c1'), live.liveSeq('c1'), live.liveSettledAt('c1')], [undefined, 0, 0, 0])
  assert.equal(live.liveStatus('c2'), 'awaiting_input')
  assert.equal(announced(), 5)
})

test('list signals within 150 ms make one reread, which leaving drops', async () => {
  const { feed, reread } = await openFeed([])
  feed.onListsChanged()
  mock.timers.tick(100)
  feed.onListsChanged()
  mock.timers.tick(49)
  assert.deepEqual(reread, [])
  mock.timers.tick(1)
  assert.deepEqual(reread, [
    queryKeys.conversations.root(), queryKeys.projects.root(), queryKeys.schedules.root(), queryKeys.actions.root(),
    queryKeys.worktreeStatus.root(), queryKeys.projectFolders.root(), queryKeys.cards.root(), queryKeys.cardTags.root(),
    queryKeys.topics.root(), queryKeys.conversation.root(), queryKeys.pullRequestWatches.root(), queryKeys.pullRequestPolicies.root(),
    queryKeys.reviewGuides.root(), queryKeys.restartResumes.root(),
  ])

  reread.length = 0
  feed.onListsChanged()
  feed.dispose()
  mock.timers.tick(500)
  assert.deepEqual(reread, [])
})

test('a burst rereads what its signals named, and everything once one names nothing', async () => {
  const { feed, reread } = await openFeed([])
  feed.onListsChanged(['topics'])
  feed.onListsChanged(['schedules', 'topics'])
  mock.timers.tick(150)
  assert.deepEqual(reread, [queryKeys.topics.root(), queryKeys.schedules.root()])

  reread.length = 0
  feed.onListsChanged(['topics'])
  // A server before kinds, or a change it could not name.
  feed.onListsChanged()
  feed.onListsChanged(['actions'])
  mock.timers.tick(150)
  assert.equal(reread.length, 14)

  // The next burst starts from nothing again.
  reread.length = 0
  feed.onListsChanged(['actions'])
  mock.timers.tick(150)
  assert.deepEqual(reread, [queryKeys.actions.root()])

  // A burst dropped on leaving leaves nothing behind for the next one.
  reread.length = 0
  feed.onListsChanged()
  feed.dispose()
  feed.onListsChanged(['folders'])
  mock.timers.tick(150)
  assert.deepEqual(reread, [queryKeys.projectFolders.root()])
})

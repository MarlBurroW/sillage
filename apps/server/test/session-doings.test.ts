import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { JournalEntry, SessionDoing, SillageEvent } from '@sillage/protocol'
import type { DoingBroadcast } from '../src/events/app-events.js'
import { SessionDoings } from '../src/sessions/doing.js'

/** Past the time a burst settles in. */
const SETTLED_MS = 480

function tracker() {
  let observe: (entry: JournalEntry) => void = () => {}
  const said: DoingBroadcast[] = []
  new SessionDoings({ subscribeAll: (listener) => { observe = listener as typeof observe; return () => {} } }, { doing: (update) => void said.push(update) })
  let seq = 0
  return { said, tell: (event: Partial<SillageEvent> & { type: string }, ts = 1_000) => observe({ conversationId: 'c1', seq: ++seq, ts, event: event as SillageEvent }) }
}

const started = (toolCallId: string, name: string, input: unknown, parentToolCallId: string | null = null) => ({ type: 'tool.started' as const, toolCallId, name, input, parentToolCallId })

test('a burst of calls says the last one once, by what names it', async () => {
  const { said, tell } = tracker()
  tell(started('t1', 'Read', { file_path: '/a.ts' }))
  tell({ type: 'tool.completed', toolCallId: 't1' })
  tell(started('t2', 'Bash', { command: 'pnpm test\npnpm lint', content: 'x'.repeat(5_000), run_in_background: true }), 2_000)
  await delay(SETTLED_MS)
  assert.deepEqual(said, [{ conversationId: 'c1', doing: { kind: 'tool', name: 'Bash', input: { command: 'pnpm test' }, since: 2_000 } satisfies SessionDoing }])
})

test('a sub-agent’s calls leave the row to the call that launched it', async () => {
  const { said, tell } = tracker()
  tell(started('t1', 'Agent', { description: 'Look around' }))
  tell(started('t2', 'Grep', { pattern: 'x' }, 't1'))
  await delay(SETTLED_MS)
  assert.equal(said.length, 1)
  assert.equal(said[0]?.doing?.kind === 'tool' && said[0].doing.name, 'Agent')
})

test('what it asks comes before what it does, until answered; the end of the turn clears it', async () => {
  const { said, tell } = tracker()
  tell(started('t1', 'Bash', { command: 'rm x' }))
  tell({ type: 'permission.requested', requestId: 'r1', toolName: 'Bash' } as never)
  await delay(SETTLED_MS)
  assert.deepEqual(said.at(-1)?.doing, { kind: 'asks', what: 'permission', toolName: 'Bash', since: 1_000 })
  tell({ type: 'permission.resolved', requestId: 'r1' } as never)
  await delay(SETTLED_MS)
  assert.equal(said.at(-1)?.doing?.kind, 'tool')
  tell({ type: 'turn.completed' } as never)
  assert.equal(said.at(-1)?.doing, null, 'at once')
  // Nothing said of a session already at rest.
  const before = said.length
  tell({ type: 'session.ended' } as never)
  assert.equal(said.length, before)
})

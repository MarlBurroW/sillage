import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lineState, toolsThatFit } from '../src/lib/session-line'
import { buildSignals, type SignalInput } from '../src/lib/signals'
import type { BackgroundWork } from '../src/lib/background'
import type { SubAgent } from '../src/lib/subagents'

const idle: SignalInput = { status: 'idle', connected: true, subAgents: [], background: [], loops: [], queued: [], pending: null, now: 0 }
const agent = (id: string) => ({ id, type: 'Explore', description: '', activity: null } as unknown as SubAgent)
const task = { description: 'pnpm dev', activity: null } as unknown as BackgroundWork

test('a session at rest has no state to say', () => {
  assert.deepEqual(lineState([]), { lead: null, figures: [] })
})

test('what needs the person comes before what runs', () => {
  const kindOf = (input: Partial<SignalInput>) => lineState(buildSignals({ ...idle, ...input })).lead?.kind
  assert.equal(kindOf({ status: 'running' }), 'running')
  assert.equal(kindOf({ status: 'awaiting_input', subAgents: [agent('a')] }), 'awaiting')
  assert.equal(kindOf({ status: 'awaiting_input', connected: false }), 'offline')
  assert.equal(kindOf({ status: 'error', connected: false }), 'error')
  // At rest, work the agent left behind is the news.
  assert.equal(kindOf({ background: [task] }), 'background')
})

test('the rest are figures, two at most, and only for what is counted', () => {
  const { lead, figures } = lineState(buildSignals({
    ...idle, status: 'running', subAgents: [agent('a'), agent('b'), agent('c')], background: [task], pending: 'plan',
    queued: [{ queueId: 'q', text: 'next', attachmentCount: 0 }],
  }))
  assert.equal(lead?.kind, 'running')
  assert.deepEqual(figures.map(({ kind, count }) => [kind, count]), [['subagents', 3], ['background', 1]])
  // A setting waiting for the next start has no figure: the sheet says it.
  assert.deepEqual(lineState(buildSignals({ ...idle, status: 'running', pending: 'plan' })).figures, [])
})

test('the width alone decides how many tools stay in sight', () => {
  // The line leaves 24 px at its ends: phones of 440, 393 and 360 px.
  assert.deepEqual([416, 369, 336].map((width) => toolsThatFit(width, 13)), [3, 2, 1])
  // Larger text gives the branch its room back first.
  assert.equal(toolsThatFit(416, 17), 1)
  assert.equal(toolsThatFit(200, 13), 0)
})

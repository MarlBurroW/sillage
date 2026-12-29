import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withoutAskedSteps } from '../src/lib/asked-step'
import type { ChatItem } from '../src/lib/chat-fold'

const call = (id: string, name: string, input: unknown, status = 'running') =>
  ({ kind: 'tool', id, name, ts: 0, input, status, parentToolCallId: null }) as unknown as ChatItem
const permission = (id: string, toolName: string, input: unknown, status = 'pending') =>
  ({ kind: 'permission', id, toolName, input, status }) as unknown as ChatItem
const question = (status = 'pending', id = 'q') => ({ kind: 'question', id, status }) as unknown as ChatItem
const ids = (items: ChatItem[]) => withoutAskedSteps(items).map((item) => (item as { id: string }).id)

test('a request takes the place of the call that waits for it, not of its neighbours', () => {
  assert.deepEqual(ids([call('a', 'Bash', { command: 'ls' }), call('b', 'Bash', { command: 'rm x' }), permission('p', 'Bash', { command: 'rm x' })]), ['a', 'p'])
  // The same to the letter: the nearest one above asked.
  assert.deepEqual(ids([call('a', 'Bash', { command: 'ls' }), call('b', 'Bash', { command: 'ls' }), permission('p', 'Bash', { command: 'ls' })]), ['a', 'p'])
  assert.deepEqual(ids([call('a', 'AskUserQuestion', {}), question()]), ['q'])
})

test('two requests at once each hide their own call', () => {
  const same = { command: 'ls' }
  assert.deepEqual(ids([call('a', 'Bash', same), call('b', 'Bash', same), permission('p', 'Bash', same), permission('r', 'Bash', same)]), ['p', 'r'])
})

test('in doubt the call stays, and so does one that is over or whose request is settled', () => {
  const doubtful = [call('a', 'Bash', { command: 'ls' }), call('b', 'Bash', { command: 'pwd' }), permission('p', 'Bash', { command: 'rm x' })]
  assert.deepEqual(ids(doubtful), ['a', 'b', 'p'])
  // The only one of its name is the one that asks, whatever the CLI made of its arguments.
  assert.deepEqual(ids([call('a', 'Bash', { command: 'rm  x' }), permission('p', 'Bash', { command: 'rm x' })]), ['p'])
  assert.deepEqual(ids([call('a', 'Bash', { command: 'ls' }, 'done'), permission('p', 'Bash', { command: 'ls' })]), ['a', 'p'])
  // Shown again, it says what the command did.
  const settled = [call('a', 'Bash', { command: 'ls' }), permission('p', 'Bash', { command: 'ls' }, 'allowed')]
  assert.equal(withoutAskedSteps(settled), settled)
})

test('the call of a question or a plan never comes back: the line of its answer says how long it took', () => {
  const plan = (status: string) => ({ kind: 'plan', id: 'plan', status }) as unknown as ChatItem
  const took = (items: ChatItem[]) => withoutAskedSteps(items).map((item) => [(item as { id: string }).id, (item as { tookMs?: number }).tookMs])
  const over = (id: string, name: string, durationMs: number | null, status = 'done') => ({ ...call(id, name, {}, status), durationMs }) as ChatItem
  assert.deepEqual(took([over('a', 'AskUserQuestion', 1200), question('answered')]), [['q', 1200]])
  assert.deepEqual(took([over('a', 'ExitPlanMode', 40, 'failed'), plan('rejected')]), [['plan', 40]])
  // Answered, and its call not back yet.
  assert.deepEqual(took([over('a', 'AskUserQuestion', null, 'running'), question('answered')]), [['q', undefined]])
  // Sent together, answered one after the other.
  assert.deepEqual(took([over('a', 'AskUserQuestion', 1), over('b', 'AskUserQuestion', 2), question('answered', 'q1'), question('answered', 'q2')]), [['q1', 1], ['q2', 2]])
  // Refused before anybody was asked, it is the only trace of it.
  assert.deepEqual(took([over('a', 'AskUserQuestion', 1, 'failed'), over('b', 'AskUserQuestion', 2), question('answered')]), [['a', undefined], ['q', 2]])
})

test('an answered question is the same object from one beat to the next', () => {
  const items = [{ ...call('a', 'AskUserQuestion', {}, 'done'), durationMs: 5 } as ChatItem, question('answered')]
  assert.equal(withoutAskedSteps(items)[0], withoutAskedSteps([...items])[0])
})

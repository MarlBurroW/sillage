import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sillageEventSchema, type SillageEvent } from '@sillage/protocol'
import { AcpToolTracker, type AcpToolTrackerOptions } from '../src/agents/acp/tool-tracker.js'

function tracker(options: AcpToolTrackerOptions) {
  const events: SillageEvent[] = [], raw: unknown[] = []
  const tools = new AcpToolTracker<{ mine: string }>({ cwd: '/work', emit: (event, native) => { sillageEventSchema.parse(event); events.push(event); raw.push(native) } }, options)
  return { tools, events, raw, types: () => events.map((event) => event.type) }
}

const edit = (oldText: string | null) => [{ type: 'diff', path: '/work/src/a.ts', oldText, newText: 'new' }]

test('the legacy channel journals the title, and a new name alone is no change', () => {
  const { tools, events, raw } = tracker({ titles: 'legacy', emptyOldTextCreates: false })
  const track = tools.open('t1', { update: { kind: 'read' }, call: { name: 'Read', input: { file_path: 'a' }, title: 'Look' }, parent: 'spawn' }, { mine: 'kept' }, 'frame-1')
  assert.equal(track.mine, 'kept')
  assert.deepEqual(events[0], { type: 'tool.started', toolCallId: 't1', name: 'Read', input: { file_path: 'a' }, title: 'Look', parentToolCallId: 'spawn' })
  assert.equal(raw[0], 'frame-1')
  assert.equal(tools.describe('t1', { name: 'Read', input: { file_path: 'a' }, title: 'Look' }), false)
  assert.equal(tools.describe('t1', { name: 'Glob', input: { file_path: 'a' }, title: 'Look' }), false)
  assert.equal(tools.describe('t1', { name: 'Read', input: { file_path: 'b' }, title: 'Look' }, 'frame-2'), true)
  assert.deepEqual(events[1], { type: 'tool.input_updated', toolCallId: 't1', input: { file_path: 'b' }, title: 'Look' })
  assert.deepEqual(tools.get('t1')?.call.input, { file_path: 'b' })
})

test('the presentation channel journals presentation and renames', () => {
  const { tools, events } = tracker({ titles: 'presentation', emptyOldTextCreates: true })
  tools.open('t1', { update: {}, call: { name: 'use_tool', input: {}, presentation: { title: 'Read the card' } }, parent: null }, { mine: '' }, null)
  assert.deepEqual(events[0], { type: 'tool.started', toolCallId: 't1', name: 'use_tool', input: {}, presentation: { title: 'Read the card' }, parentToolCallId: null })
  assert.equal(tools.describe('t1', { name: 'sillage/read_card', input: {}, presentation: { title: 'Read the card' } }), true)
  assert.deepEqual(events[1], { type: 'tool.input_updated', toolCallId: 't1', name: 'sillage/read_card', input: {}, presentation: { title: 'Read the card' } })
  // A description the runner journaled itself is the new reference.
  tools.assume('t1', { name: 'sillage/read_card', input: { number: 3 }, presentation: { title: 'Read the card' } })
  assert.equal(tools.describe('t1', { name: 'sillage/read_card', input: { number: 3 }, presentation: { title: 'Read the card' } }), false)
  assert.equal(events.length, 2)
})

test('a call announced again after it closed updates its row instead of starting another', () => {
  const { tools, types } = tracker({ titles: 'legacy', emptyOldTextCreates: false })
  tools.open('t1', { update: {}, call: { name: 'Read', input: {}, title: null }, parent: null, again: true }, { mine: '' }, null)
  assert.deepEqual(types(), ['tool.input_updated'])
  assert.equal(tools.has('t1'), true)
})

test('frames merge over the earlier ones, or over what a closed call left', () => {
  const { tools } = tracker({ titles: 'legacy', emptyOldTextCreates: false })
  assert.deepEqual(tools.merged('t1', { status: 'pending' }, { title: 'Earlier', status: 'failed' }), { title: 'Earlier', status: 'pending' })
  tools.open('t1', { update: { title: 'Run', rawInput: { command: 'ls' } }, call: { name: 'Bash', input: {}, title: null }, parent: null }, { mine: '' }, null)
  assert.deepEqual(tools.merged('t1', { status: 'completed' }, { title: 'ignored once tracked' }), { title: 'Run', rawInput: { command: 'ls' }, status: 'completed' })
})

test('cumulative output streams only what extends what was streamed', () => {
  const { tools, events } = tracker({ titles: 'legacy', emptyOldTextCreates: false })
  tools.open('t1', { update: {}, call: { name: 'Bash', input: {}, title: null }, parent: null }, { mine: '' }, null)
  for (const output of ['ab', 'ab', 'abcd', 'xyz', null, '', 'abcde']) tools.stream('t1', output)
  assert.deepEqual(events.slice(1).map((event) => event.type === 'tool.output_delta' && event.chunk), ['ab', 'cd', 'e'])
  assert.equal(tools.get('t1')?.output, 'abcde')
})

test('a successful call journals its edits; an empty old text counts as created only where the CLI means it', () => {
  for (const emptyOldTextCreates of [false, true]) {
    const { tools, events, raw } = tracker({ titles: 'legacy', emptyOldTextCreates })
    tools.open('t1', { update: {}, call: { name: 'Edit', input: {}, title: null }, parent: null }, { mine: '' }, null)
    tools.diffs('t1', edit(''))
    tools.diffs('t1', [{ type: 'content', content: { type: 'text', text: 'no diff here' } }])
    tools.complete('t1', { output: 'done', isError: false }, 'closing')
    assert.deepEqual(events.slice(1).map((event) => event.type), ['tool.completed', 'file.edited'])
    assert.equal(raw[1], 'closing')
    assert.deepEqual(events[2], { type: 'file.edited', toolCallId: 't1', path: 'src/a.ts', action: emptyOldTextCreates ? 'created' : 'modified' })
    assert.equal(tools.has('t1'), false)
  }
  const { tools, types } = tracker({ titles: 'legacy', emptyOldTextCreates: false })
  tools.open('t2', { update: {}, call: { name: 'Write', input: {}, title: null }, parent: null }, { mine: '' }, null)
  tools.diffs('t2', edit(null))
  tools.complete('t2', { output: 'refused', isError: true }, null)
  assert.deepEqual(types(), ['tool.started', 'tool.completed'], 'A failed call edited nothing')
})

test('a call abandoned at the end of a turn closes as a failure and claims no edit', () => {
  const { tools, events, raw } = tracker({ titles: 'legacy', emptyOldTextCreates: true })
  tools.open('t1', { update: {}, call: { name: 'Write', input: {}, title: null }, parent: null }, { mine: '' }, null)
  tools.diffs('t1', edit(null))
  tools.abandon('t1', 'Tool execution interrupted')
  tools.abandon('t1', 'twice')
  assert.deepEqual(events.slice(1), [{ type: 'tool.completed', toolCallId: 't1', output: 'Tool execution interrupted', isError: true, durationMs: (events[1] as { durationMs: number }).durationMs }])
  assert.equal(raw[1], undefined)
  assert.equal(tools.size, 0)
})

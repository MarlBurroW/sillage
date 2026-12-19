import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import type { ThreadItem } from '@sillage/codex-bindings/v2'
import type { SillageEvent } from '@sillage/protocol'
import { CodexItemStream } from '../src/agents/codex/item-stream.js'

// The item stream alone, with no runner and no app-server: item notifications in, events out.

function itemStream() {
  const events: SillageEvent[] = []
  const calls: string[] = []
  const stream = new CodexItemStream({
    cwd: tmpdir(),
    emit: (event) => events.push(event),
    userEcho: () => calls.push('echo'),
    completed: (item) => calls.push(`after ${item.id}`),
  })
  return { stream, events, calls }
}

const command = { type: 'commandExecution', id: 'cmd', command: 'ls', cwd: '/', status: 'completed', aggregatedOutput: 'a\n', exitCode: 0, commandActions: [] } as unknown as ThreadItem
const echo = { type: 'userMessage', id: 'user', content: [] } as unknown as ThreadItem
const types = (events: SillageEvent[]) => events.map((event) => event.type)

test('an item repeated or completed without its start is journaled once, started first', () => {
  const f = itemStream()
  f.stream.completed(command, null)
  f.stream.started(command, null)
  f.stream.completed(command, null)
  // The completion also carries the final input (`tool.input_updated`), which is not a second start.
  assert.deepEqual(types(f.events).filter((type) => type !== 'tool.input_updated'), ['tool.started', 'tool.completed'])
  assert.deepEqual(f.calls, ['after cmd'])
})

test('a steered message echoed closes the reply it cut with the text already shown, once', () => {
  const f = itemStream()
  f.stream.answerDelta('reply', 'Hal')
  f.stream.answerDelta('reply', 'f done')
  f.stream.started(echo, null)
  // The late completion of the cut reply must not add its blocks a second time.
  f.stream.completed({ type: 'agentMessage', id: 'reply', text: 'Half done, then more' } as unknown as ThreadItem, null)
  const replies = f.events.flatMap((event) => event.type === 'message.completed' ? [event.blocks] : [])
  assert.deepEqual(replies, [[{ type: 'text', text: 'Half done' }]])
  assert.deepEqual(f.calls, ['echo'])
})

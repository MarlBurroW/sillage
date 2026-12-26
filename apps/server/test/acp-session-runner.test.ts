import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { PermissionOption } from '@agentclientprotocol/sdk'
import { stopReasonOutcome, type SillageEvent } from '@sillage/protocol'
import { acpStopReason, contextUsage, permissionAnswer, permissionSuggestions, promptAttachments, richContentBlock } from '../src/agents/acp/session-runner.js'
import { TextLanes } from '../src/agents/acp/text-lanes.js'
import type { OutgoingAttachment } from '../src/agents/types.js'

const options: PermissionOption[] = [
  { optionId: 'a1', name: 'Allow', kind: 'allow_once' },
  { optionId: 'aa', name: 'Always allow', kind: 'allow_always' },
  { optionId: 'r1', name: 'Reject', kind: 'reject_once' },
]
const decided = (decision: 'allowed' | 'denied', scope: 'once' | 'session') => ({ decision, scope, decidedBy: null })

test('a permission decision picks the native option of its kind', () => {
  assert.deepEqual(permissionAnswer(options, decided('allowed', 'once')), { outcome: { outcome: 'selected', optionId: 'a1' } })
  assert.deepEqual(permissionAnswer(options, decided('allowed', 'session')), { outcome: { outcome: 'selected', optionId: 'aa' } })
  assert.deepEqual(permissionAnswer(options, decided('denied', 'once')), { outcome: { outcome: 'selected', optionId: 'r1' } })
  assert.deepEqual(permissionAnswer(options, null), { outcome: { outcome: 'cancelled' } })
})

test('allowing once never grants an always option', () => {
  const alwaysOnly = options.filter((option) => option.kind !== 'allow_once')
  assert.deepEqual(permissionAnswer(alwaysOnly, decided('allowed', 'once')), { outcome: { outcome: 'cancelled' } })
  // The other way round is fine: allowing for the session falls back to once.
  assert.deepEqual(permissionAnswer(options.filter((option) => option.kind !== 'allow_always'), decided('allowed', 'session')), { outcome: { outcome: 'selected', optionId: 'a1' } })
})

test('native options become suggestions with their scope and behavior', () => {
  assert.deepEqual(permissionSuggestions(options).map(({ id, scope, behavior }) => [id, scope, behavior]), [['a1', 'once', 'allow'], ['aa', 'session', 'allow'], ['r1', 'once', 'deny']])
})

test('text lanes split a block when the native message changes', () => {
  const events: SillageEvent[] = []
  const lanes = new TextLanes((event) => events.push(event))
  lanes.append('text', 'one ', null, 'm1')
  lanes.append('text', 'more', null, 'm1')
  lanes.append('text', 'two', null, 'm2')
  // Chunks without an ID continue the open block.
  lanes.append('text', ' end', null)
  lanes.close()
  const completed = events.filter((event) => event.type === 'message.completed').map((event) => event.type === 'message.completed' && event.blocks[0])
  assert.deepEqual(completed, [{ type: 'text', text: 'one more' }, { type: 'text', text: 'two end' }])
})

test('prompt attachments inline images and link the rest unless told not to', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-prompt-'))
  t.after(() => rmSync(dir, { recursive: true }))
  writeFileSync(join(dir, 'a.png'), 'png')
  writeFileSync(join(dir, 'b.txt'), 'txt')
  const attachment = (filename: string, mimeType: string, inlineImage: boolean): OutgoingAttachment =>
    ({ id: filename, filename, mimeType, inlineImage, path: join(dir, filename), sizeBytes: 3 }) as OutgoingAttachment
  const attachments = [attachment('a.png', 'image/png', true), attachment('b.txt', 'text/plain', false), attachment('gone.png', 'image/png', true)]
  const linked = promptAttachments({ mentions: [], attachments })
  assert.deepEqual(linked.map((block) => block.type), ['image', 'resource_link', 'text'])
  assert.deepEqual(promptAttachments({ mentions: [], attachments, links: false }).map((block) => block.type), ['image', 'text'])
})

test('context usage and rich content map to journal shapes', () => {
  assert.equal(contextUsage(10, 0), null)
  assert.deepEqual(contextUsage(50, 100)?.context, { usedTokens: 50, maxTokens: 100, ratio: 0.5 })
  assert.deepEqual(richContentBlock({ type: 'resource_link', name: 'x', uri: 'file:///x' }), { type: 'text', text: 'x: file:///x' })
  assert.equal(richContentBlock({ type: 'audio' }), null)
})

test('an ACP stop reason keeps its outcome once it is the journal\'s word', () => {
  assert.deepEqual(['end_turn', 'cancelled', 'max_tokens', 'refusal'].map(acpStopReason), ['completed', 'interrupted', 'max_tokens', 'refusal'])
  // A prompt answered without one ended normally, as the runners always read it.
  assert.equal(acpStopReason(undefined), 'completed')
  // ACP's own words, and those Copilot and Grok add: the protocol reads the journal's word as it reads the CLI's.
  for (const word of ['end_turn', 'cancelled', 'max_tokens', 'max_turn_requests', 'refusal', 'permission_denied', 'hook_blocked', 'hook_stopped', 'failed']) {
    assert.equal(stopReasonOutcome(acpStopReason(word)), stopReasonOutcome(word), word)
  }
})

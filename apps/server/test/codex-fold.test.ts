import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SillageEvent } from '@sillage/protocol'

// The fold is React-independent; only initial language selection reads browsers.
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => 'fr' }, configurable: true })
const { applyEvent, autoReviewDenialStale, emptyChatState, isAwaitingUser } = await import('../../web/src/lib/chat-fold.js')
type AutoReviewDenialState = import('@sillage/protocol/chat-state').AutoReviewDenialState

const fold = (events: SillageEvent[]) => events.reduce((state, event, index) =>
  applyEvent(state, index + 1, index * 100, event), emptyChatState())

test('rejeu : une question asynchrone garde ses choix sans bloquer l’activité', () => {
  const events: SillageEvent[] = [
    { type: 'turn.started' },
    { type: 'question.requested', requestId: 'async', blocking: false, questions: [{
      id: '0', header: '', question: 'Couleur ?', options: [{ label: 'Vert', description: '', preview: null }],
      allowOther: true, multiSelect: false, secret: false,
    }] },
    { type: 'message.delta', messageId: 'continuing', text: 'Je continue.', parentToolCallId: null },
  ]
  const state = fold(events)
  assert.equal(state.turnRunning, true)
  assert.equal(state.items.some(isAwaitingUser), false)
  const resolved = fold([...events, { type: 'question.resolved', requestId: 'async', status: 'answered', answers: { '0': ['Autre couleur'] }, decidedBy: 'user' }])
  const question = resolved.items.find((item) => item.kind === 'question')!
  assert.equal(question.kind, 'question')
  if (question.kind === 'question') assert.deepEqual(question.answers, { '0': ['Autre couleur'] })
})

test('anciens journaux bloquants et fin de plan faisant autorité sur les deltas', () => {
  const state = fold([
    { type: 'question.requested', requestId: 'old', questions: [] },
    { type: 'message.delta', messageId: 'plan', text: 'Draft', parentToolCallId: null },
    { type: 'message.completed', messageId: 'plan', role: 'assistant', blocks: [{ type: 'text', text: 'Final plan' }], parentToolCallId: null },
    { type: 'agent.notice', code: 'new-event', level: 'warning', message: 'Visible', details: { preserved: true } },
  ])
  assert.equal(state.items.some(isAwaitingUser), true)
  const message = state.items.find((item) => item.kind === 'message')!
  assert.ok(message.kind === 'message' && message.streamingText === '' && message.blocks[0]?.type === 'text' && message.blocks[0].text === 'Final plan')
  assert.ok(state.items.some((item) => item.kind === 'notice' && item.text === 'Visible' && item.details != null))
})

test('plans et diffs se mettent à jour sans doublon, les sorties restent visibles pendant un outil', () => {
  const events: SillageEvent[] = [
    { type: 'turn.started' },
    { type: 'plan.updated', items: [{ text: 'Inspecter', status: 'in_progress' }] },
    { type: 'plan.updated', items: [{ text: 'Inspecter', status: 'completed' }] },
    { type: 'diff.updated', files: [], patch: 'first patch' },
    { type: 'diff.updated', files: [], patch: 'final patch' },
    { type: 'tool.started', toolCallId: 'shell', name: 'Bash', input: { command: 'test' }, parentToolCallId: null },
    { type: 'tool.output_delta', toolCallId: 'shell', chunk: 'Starting\n' },
    { type: 'tool.output_delta', toolCallId: 'shell', chunk: 'Still running' },
  ]
  const state = fold(events)
  assert.equal(state.items.filter((item) => item.kind === 'plan_progress').length, 1)
  assert.ok(state.items.some((item) => item.kind === 'plan_progress' && item.items[0]?.status === 'completed'))
  assert.equal(state.items.filter((item) => item.kind === 'diff').length, 1)
  assert.ok(state.items.some((item) => item.kind === 'diff' && item.patch === 'final patch'))
  assert.ok(state.items.some((item) => item.kind === 'tool' && item.status === 'running' && item.output === 'Starting\nStill running'))
  const final = fold([...events, { type: 'tool.completed', toolCallId: 'shell', output: 'Final output', durationMs: 10, isError: false }])
  assert.ok(final.items.some((item) => item.kind === 'tool' && item.output === 'Final output'))
})

test('des sous-agents qui survivent à un tour échoué ne le rouvrent pas', () => {
  // Journal observé : le modèle principal sature, Codex clôt le tour, ses agents continuent seuls.
  const agent = 'codex-agent-repas'
  const events: SillageEvent[] = [
    { type: 'turn.started' },
    { type: 'tool.started', toolCallId: agent, name: 'Agent', input: { description: '/root/piece_repas' }, parentToolCallId: null },
    { type: 'error', code: 'server_overloaded', message: 'Selected model is at capacity.', recoverable: true },
    { type: 'turn.completed', stopReason: 'failed', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 },
    { type: 'tool.started', toolCallId: 'sub-shell', name: 'Bash', input: { command: 'ls' }, parentToolCallId: agent },
    { type: 'message.delta', messageId: 'sub-message', text: 'Salle à manger livrée.', parentToolCallId: agent },
  ]
  assert.equal(fold(events).turnRunning, false)
  // Le fil principal, lui, prouve toujours un tour repris sans `turn.started`.
  assert.equal(fold([...events, { type: 'message.delta', messageId: 'main', text: 'Je reprends.', parentToolCallId: null }]).turnRunning, true)
})

test('an allowed denial shows its new state in place, and a denial from another thread can no longer be allowed', () => {
  const denial = (reviewId: string, threadId: string): SillageEvent => ({ type: 'agent.notice', id: `auto-review-${reviewId}`,
    code: 'codex_auto_review_denied', level: 'warning', message: 'Denied', details: { reviewId, threadId, action: { type: 'command', command: 'rm' } } })
  const state = fold([
    denial('r1', 'thread-a'),
    denial('r2', 'thread-a'),
    { type: 'agent.notice', code: 'codex_auto_review_allowed', level: 'info', message: 'Allowed', details: { reviewId: 'r1' } },
    { type: 'session.started', agent: 'codex', agentSessionId: 'thread-b', model: 'm', cwd: '/', tools: [] },
  ])
  const notices = state.items.filter((item) => item.kind === 'notice')
  // Shown on its own line rather than folded among warnings; the approval adds no line.
  assert.equal(notices.length, 2)
  assert.equal(notices[0]!.kind === 'notice' && notices[0]!.level, undefined)
  assert.deepEqual(notices.map((item) => item.kind === 'notice' && item.details), [
    { reviewId: 'r1', threadId: 'thread-a', action: { type: 'command', command: 'rm' }, allowed: true },
    { reviewId: 'r2', threadId: 'thread-a', action: { type: 'command', command: 'rm' } },
  ])
  // Staleness is read against the thread the session runs now, not written into earlier denials.
  assert.equal(state.agentSessionId, 'thread-b')
  assert.deepEqual(notices.map((item) => item.kind === 'notice' && autoReviewDenialStale(item.details as AutoReviewDenialState, state.agentSessionId)), [false, true])
  assert.equal(autoReviewDenialStale(notices[1]!.kind === 'notice' ? notices[1]!.details as AutoReviewDenialState : undefined, 'thread-a'), false)
})

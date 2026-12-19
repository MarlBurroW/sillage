import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import fc from 'fast-check'
import type { ConversationStatus, SillageEvent } from '@sillage/protocol'
import { TurnLifecycle } from '../src/agents/turn-lifecycle.js'
import { closeOpenTurn } from '../src/sessions/session-journal.js'
import { anyJournal } from './property-journals.js'
import { foldJournal, journalDatabase, runs } from './property-support.js'

/**
 * Turn rules, searched rather than hand-picked:
 * - a runner's turns are bracketed: every `turn.started` it journals is followed by exactly one
 *   `turn.completed` before the next, unless the process died (`abandon`);
 * - a completion or a watchdog belonging to an earlier turn never closes the one in progress;
 * - `closeOpenTurn` finds a turn open exactly when the thread shows one, closes it with one
 *   completion, and writes nothing when run again.
 */

type Action =
  | { do: 'begin'; status: boolean }
  /** `which`: the turn in progress, an earlier one, or no token at all. */
  | { do: 'end'; which: 'current' | 'stale' | 'any'; reason: string }
  | { do: 'arm'; graceMs: number }
  | { do: 'wait'; ms: number }
  | { do: 'abandon' }
  | { do: 'settle' }
  | { do: 'dispose' }
  | { do: 'block'; blocking: boolean }

const action: fc.Arbitrary<Action> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: fc.constant('begin' as const), status: fc.boolean() }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('end' as const), which: fc.constantFrom('current' as const, 'stale' as const, 'any' as const), reason: fc.constantFrom('completed', 'cancelled', 'interrupted') }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('arm' as const), graceMs: fc.integer({ min: 1, max: 50 }) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('wait' as const), ms: fc.integer({ min: 1, max: 60 }) }) },
  { weight: 1, arbitrary: fc.constant({ do: 'abandon' as const }) },
  { weight: 1, arbitrary: fc.constant({ do: 'settle' as const }) },
  { weight: 1, arbitrary: fc.constant({ do: 'dispose' as const }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('block' as const), blocking: fc.boolean() }) },
)

test('property: TurnLifecycle matches a one-token model under any order of begins, ends, watchdogs and deaths', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    fc.assert(fc.property(fc.array(action, { maxLength: 40 }), (actions) => {
      mock.timers.reset()
      mock.timers.enable({ apis: ['setTimeout'] })
      const seen: string[] = []
      const interactions = { hasBlocking: false, expireAll: () => { seen.push('expire') } }
      const turn = new TurnLifecycle({
        emit: (event: SillageEvent) => { seen.push(event.type === 'turn.completed' ? `turn.completed:${event.stopReason}` : event.type) },
        setStatus: (status: ConversationStatus) => { seen.push(`status:${status}`) },
      }, interactions)

      // The model: one token, a counter, and the watchdog's turn and deadline.
      const model = { current: null as number | null, counter: 0, clock: 0, watchdog: null as { token: number; at: number } | null }
      const fired: number[] = []
      let expected: string[] = []
      const journal: string[] = []

      for (const step of actions) {
        seen.length = 0
        expected = []
        if (step.do === 'begin') {
          const opened = model.current === null
          if (opened) {
            model.current = model.counter += 1
            expected.push('turn.started')
            if (step.status) expected.push(interactions.hasBlocking ? 'status:awaiting_input' : 'status:running')
          }
          assert.equal(turn.begin({ status: step.status }), model.current)
        } else if (step.do === 'end') {
          // A stale token is any earlier turn's; with none yet, the call names a turn that never was.
          const token = step.which === 'current' ? model.current ?? undefined : step.which === 'stale' ? (model.current ?? model.counter + 1) - 1 : undefined
          const closes = model.current !== null && (token === undefined || token === model.current)
          if (closes) {
            model.current = null
            model.watchdog = null
            expected.push('close', 'expire', `turn.completed:${step.reason}`, 'status:idle')
          }
          assert.equal(turn.end({ stopReason: step.reason, close: () => { seen.push('close') } }, token), closes)
        } else if (step.do === 'arm') {
          if (model.current !== null) model.watchdog = { token: model.current, at: model.clock + step.graceMs }
          turn.armWatchdog(step.graceMs, (token) => { fired.push(token) })
        } else if (step.do === 'wait') {
          const before = fired.length
          model.clock += step.ms
          mock.timers.tick(step.ms)
          const due = model.watchdog !== null && model.watchdog.at <= model.clock ? model.watchdog : null
          if (due) model.watchdog = null
          // Armed for a turn, the watchdog speaks for that turn only, and once.
          assert.deepEqual(fired.slice(before), due && due.token === model.current ? [due.token] : [])
        } else if (step.do === 'abandon') {
          model.current = null
          model.watchdog = null
          turn.abandon()
        } else if (step.do === 'settle') {
          expected.push('expire', 'status:idle')
          turn.settleWithoutTurn()
        } else if (step.do === 'dispose') {
          model.watchdog = null
          turn.dispose()
        } else {
          interactions.hasBlocking = step.blocking
        }
        assert.deepEqual(seen, expected, JSON.stringify(step))
        assert.equal(turn.open, model.current !== null)
        assert.equal(turn.token, model.current)
        journal.push(...seen.filter((entry) => entry.startsWith('turn.')).map((entry) => entry.split(':')[0]!), ...(step.do === 'abandon' ? ['death'] : []))
      }

      // Bracketing: no two starts without an end or a death between them, no end without a start.
      let open = false
      for (const entry of journal) {
        if (entry === 'turn.started') { assert.equal(open, false, 'a turn started over an open one'); open = true }
        else if (entry === 'turn.completed') { assert.equal(open, true, 'a turn completed twice'); open = false }
        else open = false
      }
    }), runs(400))
  } finally {
    mock.timers.reset()
  }
})

/** Journal events that matter to a turn's opening and closing, in the thread's fold and in `closeOpenTurn`. */
const turnEvent: fc.Arbitrary<SillageEvent> = fc.oneof(
  { weight: 3, arbitrary: fc.constant<SillageEvent>({ type: 'turn.started' }) },
  { weight: 3, arbitrary: fc.constant<SillageEvent>({ type: 'turn.completed', stopReason: 'end_turn', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }) },
  { weight: 1, arbitrary: fc.constant<SillageEvent>({ type: 'session.ended', reason: 'interrupted' }) },
  { weight: 2, arbitrary: fc.boolean().map((recoverable): SillageEvent => ({ type: 'error', code: 'runner_failed', message: 'x', recoverable })) },
  // Output proves a turn to the fold even without `turn.started`; a sub-agent's does not.
  { weight: 3, arbitrary: fc.constantFrom(null, 'agent-call').map((parentToolCallId): SillageEvent => ({ type: 'message.delta', messageId: `m-${parentToolCallId}`, text: 'x', parentToolCallId })) },
  { weight: 2, arbitrary: fc.constantFrom(null, 'agent-call').map((parentToolCallId): SillageEvent => ({ type: 'tool.started', toolCallId: `t-${parentToolCallId}`, name: 'Bash', input: {}, parentToolCallId })) },
  { weight: 1, arbitrary: fc.constant<SillageEvent>({ type: 'thinking.progress', estimatedTokens: 10 }) },
  { weight: 1, arbitrary: fc.constant<SillageEvent>({ type: 'message.completed', messageId: 'u', role: 'user', blocks: [{ type: 'text', text: 'hi' }], parentToolCallId: null }) },
)

const shared = journalDatabase()
test.after(() => shared.sqlite.close())

test('property: closeOpenTurn reads an open turn as the thread does, and closes it once', () => {
  fc.assert(fc.property(fc.oneof(fc.array(turnEvent, { maxLength: 14 }), anyJournal(30)), (events) => {
    const id = shared.conversation()
    for (const event of events) shared.log.append(id, event)
    const shownRunning = foldJournal(shared.log, id).turnRunning
    assert.equal(shared.log.turnShownOpen(id), shownRunning, 'the server and the thread disagree on whether a turn is in progress')

    closeOpenTurn(shared.log, id, 'interrupted')
    const after = shared.log.read(id, 0, 1000).length
    assert.equal(foldJournal(shared.log, id).turnRunning, false, 'the thread still shows the turn running after it was closed')
    // A completion is journaled for a turn the thread showed, and for nothing else.
    assert.equal(after, events.length + (shownRunning ? 1 : 0), shownRunning ? 'the open turn was not closed with one completion' : 'a completion was journaled for a turn already over')

    closeOpenTurn(shared.log, id, 'interrupted')
    assert.equal(shared.log.read(id, 0, 1000).length, after, 'closing twice wrote twice')
  }), runs(300))
})

// Reduced from the property above. The thread takes main-thread output for a turn in progress even
// without `turn.started` (a resumed session, a late fragment); `closeOpenTurn` read the markers
// alone, found no turn, and Stop on a conversation without a CLI left the thread running.
test('closeOpenTurn closes a turn the thread recognized by its output alone', () => {
  const completion: SillageEvent = { type: 'turn.completed', stopReason: 'end_turn', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
  const cases: SillageEvent[][] = [
    [{ type: 'thinking.progress', estimatedTokens: 10 }],
    [{ type: 'turn.started' }, completion, { type: 'message.delta', messageId: 'late', text: 'x', parentToolCallId: null }],
    [{ type: 'turn.started' }, completion, { type: 'tool.started', toolCallId: 'late', name: 'Bash', input: {}, parentToolCallId: null }],
  ]
  for (const events of cases) {
    const id = shared.conversation()
    for (const event of events) shared.log.append(id, event)
    assert.equal(foldJournal(shared.log, id).turnRunning, true)
    closeOpenTurn(shared.log, id, 'interrupted')
    assert.equal(foldJournal(shared.log, id).turnRunning, false)
    assert.deepEqual(shared.log.read(id, 0, 100).at(-1)?.event, { ...completion, stopReason: 'interrupted', outcome: 'interrupted' })
  }

  // A sub-agent outliving its turn proves nothing: no completion is written for it.
  const id = shared.conversation()
  for (const event of [{ type: 'turn.started' }, completion, { type: 'message.delta', messageId: 'sub', text: 'x', parentToolCallId: 'agent-call' }] satisfies SillageEvent[]) shared.log.append(id, event)
  closeOpenTurn(shared.log, id, 'interrupted')
  assert.equal(shared.log.read(id, 0, 100).length, 3)
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { sillageEventSchema, TURN_OUTCOMES, type ConversationStatus, type SillageEvent, type TurnOutcome } from '@sillage/protocol'
import { applyEvent, emptyChatState } from '@sillage/protocol/chat-state'
import { TurnLifecycle } from '../src/agents/turn-lifecycle.js'
import type { AgentRunner, RunnerContext } from '../src/agents/types.js'
import { assertTurnsBracketed, turnMarker, type TurnMarker } from './turn-invariants.js'

/**
 * One scenario every runner plays through its own fake CLI, and one verifier for what each of them
 * journals. Each runner had its own tests, written against its own fixture, and the rules that
 * keep a conversation usable drifted between them: a turn left open, a session stuck `running`, a
 * prompt nobody could answer any more were fixed one runner at a time (8 to 10 times between
 * 21 Nov and 12 Dec 2026). Here they are checked on all of them at once, so a runner that breaks
 * one fails the same test as its neighbours.
 */

export type RunnerKind = 'claude' | 'codex' | 'opencode' | 'opencode2' | 'grok' | 'copilot' | 'antigravity'

/** The steps of the common scenario, in the order they are played on one runner. */
export const CONTRACT_STEPS = ['text', 'tool', 'permission', 'queued', 'interrupt', 'interrupt-queued', 'interrupt-early', 'interrupt-asking', 'watchdog', 'crash'] as const
export type ContractStep = typeof CONTRACT_STEPS[number]

/**
 * The message that makes a kind's fixture play the CLI's side of each step. Functions, so that
 * each message carries ids of its own: some CLIs never close an id twice.
 */
export interface ContractScripts {
  /** Answered with text. */
  text: () => string
  /** A command with output, an edit that succeeds and an edit that fails, then text. */
  tool: () => string
  /** Asks permission for a command, runs it once allowed, then text. */
  permission: () => string
  /** Text after a pause long enough for a second message to queue behind it. */
  slow: () => string
  /** Starts a command that runs until the CLI is asked to stop, and honours that request. */
  interrupt: () => string
  /**
   * Like `interrupt`, but the CLI answers the request at once and ends the turn only a moment
   * later, as a CLI unwinding a command does. Kinds without it skip the `interrupt-queued` step.
   */
  interruptLate?: () => string
  /**
   * Says nothing until the CLI is asked to stop, and honours that request: Stop reaches the turn
   * before the CLI has acknowledged it in any way. Kinds without it skip `interrupt-early`.
   */
  silent?: () => string
  /**
   * Asks permission for a command and waits for the answer, honouring a request to stop meanwhile.
   * Kinds without it skip `interrupt-asking`.
   */
  interruptAsking?: () => string
  /** Starts a command that runs until the CLI is asked to stop, and ignores that request. */
  watchdog: () => string
  /** Starts a command, then the CLI process dies. */
  crash: () => string
  /**
   * Played instead of `crash` when given: the process dies while a permission it asked for still
   * waits, which nobody can answer any more.
   */
  crashAsking?: () => string
}

/** A kind's runner, started on its fixture, with the scripts that drive it. */
export interface ContractFixture {
  runner: AgentRunner
  scripts: ContractScripts
  /** Call ids of the tool step's edits: one must be journaled as a file edit, the other must not. */
  edits: { succeeded: string; failed: string }
  /** For runners keeping their own interrupt grace rather than `TurnLifecycle`'s: shortens it, returns the restore. */
  shortenGrace?: (ms: number) => () => void
  /**
   * The runner opens the turn of a message it is handed without journaling its `turn.started`:
   * the session layer wrote it when it announced the message (`MessageDelivery.announce`). The
   * contract then writes it before each hand-over, with the status `announce` sets.
   */
  announcedTurns?: boolean
}

/** Where the runner's journal, status and permission cards go: the contract records them. */
export type ContractContext = Pick<RunnerContext, 'conversationId' | 'emit' | 'setStatus' | 'openPermissionRequest' | 'closePermissionRequest'>

/** Starts a kind's runner on its fixture with the contract's context merged into its own. */
export type ContractDrive = (ctx: ContractContext, t: TestContext) => Promise<ContractFixture>

/** What the contract saw, in the order it happened. */
export type ContractEntry =
  | { kind: 'event'; event: SillageEvent }
  | { kind: 'status'; status: ConversationStatus }
  | { kind: 'step'; step: ContractStep }
  /** A message handed to the runner, as the session manager would. */
  | { kind: 'sent'; label: string }

/** Short enough to see a watchdog close a turn, long enough for a fixture to confirm a cancel first. */
const GRACE_MS = 400
const WAIT_MS = 8_000

/**
 * Plays the common scenario on one runner and checks its journal; use as a `test` body. `kind`
 * names the runner in failure messages, `drive` starts it on its fixture.
 */
export function runnerContract(kind: RunnerKind, drive: ContractDrive): (t: TestContext) => Promise<void> {
  return async (t) => {
    const entries: ContractEntry[] = []
    const failures: string[] = []
    const queue: { label: string; text: string }[] = []
    let status: ConversationStatus = 'idle'
    let fixture: ContractFixture | null = null

    const excerpt = (from = Math.max(0, entries.length - 25)) => entries.slice(from).map(describe).join('\n  ')
    const turnShownOpen = (): boolean => {
      const marker = entries.findLast((entry) => entry.kind === 'event' && turnMarker(entry.event) !== null)
      return marker?.kind === 'event' && marker.event.type === 'turn.started'
    }
    /** Settles once the runner has taken the message, or failed to (a failure is recorded). */
    const send = (label: string, text: string): Promise<void> => {
      // The CLI would take it into the turn still open, whose end then closed the new one.
      if (turnShownOpen()) failures.push(`${label} reached the CLI while the previous turn was still open`)
      entries.push({ kind: 'sent', label })
      if (fixture!.announcedTurns) {
        entries.push({ kind: 'event', event: { type: 'turn.started' } })
        ctx.setStatus('running')
      }
      return fixture!.runner.send(text, [], [], []).catch((error: unknown) => {
        failures.push(`send ${label} failed: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    // A message typed now: sent at once while the conversation shows idle, queued otherwise.
    const type = (label: string, text: string): void => {
      if (status === 'idle' && queue.length === 0) void send(label, text)
      else queue.push({ label, text })
    }
    // The session manager's queue: a message typed during a turn waits for the conversation to be
    // idle again, then goes on its own (`settleIdle`, detached from the status change).
    const flush = (): void => {
      if (status !== 'idle') return
      const next = queue.shift()
      if (next) send(next.label, next.text)
    }
    const ctx: ContractContext = {
      conversationId: `contract-${kind}-${randomUUID()}`,
      emit: (event) => {
        const parsed = sillageEventSchema.safeParse(event)
        if (!parsed.success) failures.push(`${event.type} does not match the event schema: ${parsed.error.message}`)
        entries.push({ kind: 'event', event })
      },
      setStatus: (next) => {
        entries.push({ kind: 'status', status: next })
        status = next
        if (next === 'idle' && queue.length > 0) setImmediate(flush)
      },
      openPermissionRequest: () => randomUUID(),
      closePermissionRequest: () => {},
    }

    const graceCap = TurnLifecycle.graceCapMs
    TurnLifecycle.graceCapMs = GRACE_MS
    t.after(() => { TurnLifecycle.graceCapMs = graceCap })

    fixture = await drive(ctx, t)
    const { runner, scripts } = fixture
    const restoreGrace = fixture.shortenGrace?.(GRACE_MS)
    if (restoreGrace) t.after(restoreGrace)

    const events = (from: number) => entries.slice(from).flatMap((entry) => (entry.kind === 'event' ? [entry.event] : []))
    const count = (from: number, type: SillageEvent['type']) => events(from).filter((event) => event.type === type).length
    const until = async (check: () => boolean, label: string, from: number): Promise<void> => {
      const deadline = Date.now() + WAIT_MS
      while (!check()) {
        if (failures.length > 0) assert.fail(`${kind}: ${failures.join('; ')}\n  ${excerpt(from)}`)
        if (Date.now() > deadline) assert.fail(`${kind}: no ${label} within ${WAIT_MS} ms\n  ${excerpt(from)}`)
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    }
    const begin = (step: ContractStep): number => {
      entries.push({ kind: 'step', step })
      return entries.length
    }
    const turnRunning = (from: number) => count(from, 'turn.started') > count(from, 'turn.completed')

    // A message answered with text.
    let from = begin('text')
    send('text', scripts.text())
    await until(() => count(from, 'turn.completed') === 1, 'turn.completed', from)

    // A command with output, a successful edit and a failed one.
    from = begin('tool')
    send('tool', scripts.tool())
    await until(() => count(from, 'turn.completed') === 1, 'turn.completed', from)

    // A permission, allowed from the card.
    from = begin('permission')
    send('permission', scripts.permission())
    await until(() => count(from, 'permission.requested') === 1, 'permission.requested', from)
    const asked = events(from).find((event) => event.type === 'permission.requested')!
    assert.equal(runner.resolvePermission(asked.requestId, { decision: 'allowed', scope: 'once', decidedBy: 'contract' }), true, `${kind}: the permission was no longer pending`)
    await until(() => count(from, 'turn.completed') === 1, 'turn.completed', from)

    // A message typed while a turn runs waits for it to end, then gets a turn of its own.
    from = begin('queued')
    send('slow', scripts.slow())
    await until(() => turnRunning(from) && status !== 'idle', 'running turn', from)
    queue.push({ label: 'queued after slow', text: scripts.text() })
    await until(() => count(from, 'turn.completed') === 2 && status === 'idle', 'two completed turns', from)

    // Stop in the middle of a command, with a message waiting: the CLI confirms, then the
    // waiting message goes, and only then.
    from = begin('interrupt')
    send('interrupt', scripts.interrupt())
    await until(() => count(from, 'tool.started') > 0, 'tool.started', from)
    queue.push({ label: 'queued after interrupt', text: scripts.text() })
    await runner.interrupt()
    await until(() => count(from, 'turn.completed') === 2 && status === 'idle', 'two completed turns', from)

    // A message typed once Stop has been taken, before the stopped turn has ended: the CLI's
    // answer to the request is not that end. Claude went idle on the answer, and a message typed
    // then reached the CLI inside the old turn, whose `result` closed the new one.
    if (scripts.interruptLate) {
      from = begin('interrupt-queued')
      send('interrupt late', scripts.interruptLate())
      await until(() => count(from, 'tool.started') > 0, 'tool.started', from)
      await runner.interrupt()
      type('typed during interrupt', scripts.text())
      await until(() => count(from, 'turn.completed') === 2 && status === 'idle', 'two completed turns', from)
    }

    // Stop as soon as the runner has the message, before the CLI has said anything: the turn the
    // hand-over opened is the one stopped, not left running behind an idle conversation.
    if (scripts.silent) {
      from = begin('interrupt-early')
      await send('silent', scripts.silent())
      await runner.interrupt()
      await until(() => count(from, 'turn.completed') === 1 && status === 'idle', 'turn.completed', from)
    }

    // Stop while a permission waits: the card is withdrawn before the turn ends, and the
    // conversation does not stay awaiting an answer nobody can give.
    if (scripts.interruptAsking) {
      from = begin('interrupt-asking')
      void send('interrupt asking', scripts.interruptAsking())
      await until(() => count(from, 'permission.requested') === 1, 'permission.requested', from)
      await runner.interrupt()
      await until(() => count(from, 'turn.completed') === 1 && status === 'idle', 'turn.completed', from)
      assert.equal(count(from, 'permission.resolved'), 1, `${kind}: the waiting permission was not withdrawn\n  ${excerpt(from)}`)
    }

    // Stop while the CLI ignores the request: the runner's own watchdog closes the turn. Not
    // awaited: a wedged CLI may never answer the request itself.
    from = begin('watchdog')
    send('watchdog', scripts.watchdog())
    await until(() => count(from, 'tool.started') > 0, 'tool.started', from)
    runner.interrupt().catch(() => {})
    await until(() => count(from, 'turn.completed') === 1 && status === 'idle', 'turn closed by the watchdog', from)

    // The CLI process dies in the middle of a command, with a permission waiting where the fixture
    // can ask for one: the verifier then sees it withdrawn before `session.ended`.
    from = begin('crash')
    void send('crash', (scripts.crashAsking ?? scripts.crash)())
    if (scripts.crashAsking) await until(() => count(from, 'permission.requested') === 1, 'permission.requested before the crash', from)
    await until(() => count(from, 'session.ended') === 1 && status === 'error', 'session.ended after the crash', from)
    if (scripts.crashAsking) assert.equal(count(from, 'permission.resolved'), 1, `${kind}: the permission waiting at the crash was not withdrawn\n  ${excerpt(from)}`)

    if (failures.length > 0) assert.fail(`${kind}: ${failures.join('; ')}`)
    verifyContractJournal(kind, entries, fixture.edits)
  }
}

/** Outcome each step's turns must end with, in order; the crash ends none. */
const STEP_OUTCOMES: Record<ContractStep, TurnOutcome[]> = {
  text: ['completed'],
  tool: ['completed'],
  permission: ['completed'],
  queued: ['completed', 'completed'],
  interrupt: ['interrupted', 'completed'],
  'interrupt-queued': ['interrupted', 'completed'],
  'interrupt-early': ['interrupted'],
  'interrupt-asking': ['interrupted'],
  watchdog: ['interrupted'],
  crash: [],
}

const REQUESTS: Partial<Record<SillageEvent['type'], SillageEvent['type']>> = {
  'permission.requested': 'permission.resolved',
  'question.requested': 'question.resolved',
  'elicitation.requested': 'elicitation.resolved',
  'plan.review_requested': 'plan.review_resolved',
}

/**
 * The rules, on the whole run of one runner:
 * - turns are bracketed (`assertTurnsBracketed`), and every `turn.completed` carries an outcome,
 *   the one its step expects;
 * - a main-thread call starts inside a turn, and a turn that completed normally leaves none
 *   running (an interrupted CLI may not answer for its calls: the thread closes those);
 * - every prompt is resolved or expired before its turn ends;
 * - `file.edited` only follows a call that succeeded;
 * - the conversation never shows idle while a turn is open, is idle after each turn, and shows
 *   an error after the crash;
 * - folded as the thread folds it, the journal leaves no turn running.
 */
export function verifyContractJournal(kind: RunnerKind, entries: ContractEntry[], edits: ContractFixture['edits']): void {
  const at = (index: number) => `${kind}, ${stepOf(entries, index)}: ${describe(entries[index]!)}\n  ${entries.slice(Math.max(0, index - 12), index + 3).map(describe).join('\n  ')}`
  const indexed = entries.flatMap((entry, index) => (entry.kind === 'event' ? [{ event: entry.event, index }] : []))

  // Bracketing, and the outcome of each turn against its step.
  const markers = indexed.flatMap(({ event, index }) => {
    const marker = turnMarker(event)
    return marker ? [{ marker, index }] : []
  })
  assertTurnsBracketed(markers.map(({ marker }) => marker as TurnMarker), (position) => at(markers[position]!.index))
  const outcomes = new Map<ContractStep, TurnOutcome[]>()
  for (const { event, index } of indexed) {
    if (event.type !== 'turn.completed') continue
    assert.ok(event.outcome !== undefined && TURN_OUTCOMES.includes(event.outcome), `turn.completed without an outcome (${at(index)})`)
    const step = stepOf(entries, index)
    outcomes.set(step, [...(outcomes.get(step) ?? []), event.outcome])
  }
  // Only the steps played: a kind whose fixture cannot play one skips it.
  for (const step of CONTRACT_STEPS) {
    if (!entries.some((entry) => entry.kind === 'step' && entry.step === step)) continue
    assert.deepEqual(outcomes.get(step) ?? [], STEP_OUTCOMES[step], `${kind}, ${step}: turn outcomes`)
  }

  // Calls: started inside a turn, all answered by the end of a turn that completed normally.
  let open = false
  let running = new Set<string>()
  const completed = new Map<string, boolean>()
  for (const { event, index } of indexed) {
    if (event.type === 'turn.started') { open = true; running = new Set() }
    if (event.type === 'tool.started' && !event.parentToolCallId) {
      assert.ok(open, `a call started outside any turn (${at(index)})`)
      running.add(event.toolCallId)
    }
    if (event.type === 'tool.completed') { running.delete(event.toolCallId); completed.set(event.toolCallId, event.isError) }
    if (event.type === 'turn.completed') {
      if (event.outcome === 'completed') assert.deepEqual([...running], [], `a turn completed with calls still running (${at(index)})`)
      open = false
    }
    if (event.type === 'session.ended') open = false
    if (event.type === 'file.edited') {
      assert.equal(completed.get(event.toolCallId), false, `file.edited for a call that did not succeed (${at(index)})`)
    }
  }
  const edited = new Set(indexed.flatMap(({ event }) => (event.type === 'file.edited' ? [event.toolCallId] : [])))
  assert.ok(edited.has(edits.succeeded), `${kind}: the successful edit ${edits.succeeded} was not journaled as a file edit`)
  assert.ok(!edited.has(edits.failed), `${kind}: the failed edit ${edits.failed} was journaled as a file edit`)

  // Prompts: resolved, or expired, before their turn ends.
  const pending = new Map<string, number>()
  for (const { event, index } of indexed) {
    if (event.type in REQUESTS && 'requestId' in event) {
      if (event.type !== 'question.requested' || event.blocking) pending.set(event.requestId, index)
    }
    if (Object.values(REQUESTS).includes(event.type) && 'requestId' in event) pending.delete(event.requestId)
    if (event.type === 'turn.completed' || event.type === 'session.ended') {
      for (const [, asked] of pending) assert.fail(`a prompt outlived its turn (${at(asked)}), which ended at\n  ${at(index)}`)
    }
  }

  // Status: never idle in a turn, idle after each, an error after the crash.
  open = false
  let closedAt: number | null = null
  for (const [index, entry] of entries.entries()) {
    if (entry.kind === 'event') {
      const marker = turnMarker(entry.event)
      if (marker === 'turn.started') {
        assert.equal(closedAt, null, `a turn started before the conversation showed idle after the previous one (${at(index)})`)
        open = true
      } else if (marker === 'turn.completed') {
        open = false
        closedAt = index
      } else if (marker === 'death') {
        open = false
      }
    } else if (entry.kind === 'status') {
      assert.ok(!(open && entry.status === 'idle'), `the conversation showed idle while its turn was open (${at(index)})`)
      if (closedAt !== null) {
        assert.equal(entry.status, 'idle', `after a turn, the conversation showed ${entry.status} (${at(index)})`)
        closedAt = null
      }
    }
  }
  assert.equal(closedAt, null, `${kind}: the last turn never returned the conversation to idle`)
  const lastStatus = [...entries].reverse().find((entry) => entry.kind === 'status')
  assert.deepEqual(lastStatus, { kind: 'status', status: 'error' }, `${kind}: the crash did not leave the conversation in error`)

  // The thread agrees: nothing left running.
  let state = emptyChatState()
  indexed.forEach(({ event }, seq) => { state = applyEvent(state, seq + 1, seq + 1, event) })
  assert.equal(state.turnRunning, false, `${kind}: the thread still shows a turn running`)
}

function stepOf(entries: ContractEntry[], index: number): ContractStep {
  for (let i = index; i >= 0; i -= 1) {
    const entry = entries[i]!
    if (entry.kind === 'step') return entry.step
  }
  return 'text'
}

function describe(entry: ContractEntry): string {
  if (entry.kind === 'status') return `status ${entry.status}`
  if (entry.kind === 'step') return `-- ${entry.step}`
  if (entry.kind === 'sent') return `sent ${entry.label}`
  const event = entry.event
  switch (event.type) {
    case 'turn.completed': return `turn.completed ${event.stopReason}/${event.outcome ?? '-'}`
    case 'tool.started': return `tool.started ${event.toolCallId} ${event.name}${event.parentToolCallId ? ` in ${event.parentToolCallId}` : ''}`
    case 'tool.completed': return `tool.completed ${event.toolCallId}${event.isError ? ' error' : ''}`
    case 'file.edited': return `file.edited ${event.toolCallId} ${event.path}`
    case 'permission.requested': return `permission.requested ${event.toolName}`
    case 'permission.resolved': return `permission.resolved ${event.decision}`
    case 'error': return `error ${event.code}: ${event.message.slice(0, 80)}`
    case 'message.completed': return `message.completed ${event.role} ${event.messageId}`
    default: return event.type
  }
}

import { turnOutcome } from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'

/** Statuses that say a conversation still has work under way, so its run cannot be judged yet. */
export function conversationWorking(thread: { status: string; background: number; loops: number }): boolean {
  return thread.status === 'running' || thread.status === 'awaiting_input' || thread.background > 0 || thread.loops > 0
}

/**
 * How a run (a scheduled task's, a benchmark's) ended once its conversation is at rest, read from
 * the journal's last word: `pending` while the CLI has not spoken yet (a conversation is idle
 * between its creation and the CLI's first status, and judging it then would close runs at birth).
 *
 * The last word alone is not enough. A turn that fails journals its `error` before its
 * `turn.completed`, and Claude closes an API failure as an `is_error` success: a run read as
 * succeeded because its last event was a `turn.completed`. The turn's outcome decides instead.
 */
export function restingRunVerdict(
  log: EventLog,
  conversationId: string,
  status: string,
): { status: 'pending' } | { status: 'succeeded' } | { status: 'failed'; error: string } {
  if (status === 'interrupted') {
    return { status: 'failed', error: 'Run interrupted before completion (manual stop or Sillage restart).' }
  }
  // Enough entries to reach back past one turn's errors to the turn.completed before it.
  const recent = log.latest(conversationId, ['turn.completed', 'error'], 20)
  const last = recent[0]?.event
  if (last?.type === 'error') return { status: 'failed', error: last.message }
  if (status === 'error') return { status: 'failed', error: 'The CLI ended in error.' }
  if (!last) return { status: 'pending' }
  if (last.type !== 'turn.completed') return { status: 'succeeded' }

  const outcome = turnOutcome(last)
  if (outcome === 'completed') return { status: 'succeeded' }
  if (outcome === 'interrupted') return { status: 'failed', error: 'The turn was stopped before it finished.' }
  // The turn's own error says more than its stop reason; stop at the previous turn's end.
  for (const entry of recent.slice(1)) {
    if (entry.event.type === 'turn.completed') break
    if (entry.event.type === 'error') return { status: 'failed', error: entry.event.message }
  }
  return { status: 'failed', error: `The turn ended in failure (${last.stopReason}).` }
}

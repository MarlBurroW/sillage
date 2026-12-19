import { z } from 'zod'

/**
 * How a turn ended, in words that do not depend on the CLI: `turn.completed.outcome`.
 *
 * `stopReason` keeps the CLI's own word, and no two CLIs share a vocabulary: Claude writes its SDK
 * result subtype (`success`, `error_during_execution`, `error_max_turns`…), Codex its TurnStatus
 * (`completed`, `interrupted`, `failed`), the ACP CLIs their stop reason (`end_turn`, `cancelled`,
 * `max_tokens`, `refusal`…). A reader comparing it with one CLI's words misjudged the others: a
 * Codex turn that ended normally passed for one a usage limit had stopped, a Claude failure went
 * unreported in a hand-off.
 *
 * - `completed`: the agent finished its turn.
 * - `interrupted`: someone stopped it: Stop, or a refused permission that ends the whole turn.
 * - `failed`: an error or a cap (turns, tokens, budget, a refusal, a hook) ended it first.
 *
 * No `limit` outcome: no CLI says reliably that a usage limit ended its turn. Claude closes such a
 * turn as an `is_error` success, Codex as failed, and an account with credits keeps working after a
 * `rejected` rate-limit snapshot. The usage-limit resume recognizes a limit stop from that snapshot
 * plus an error or a `failed` outcome: a turn someone stopped was still running.
 */
export const TURN_OUTCOMES = ['completed', 'interrupted', 'failed'] as const
export const turnOutcomeSchema = z.enum(TURN_OUTCOMES)
export type TurnOutcome = z.infer<typeof turnOutcomeSchema>

/**
 * Native words of a normal end: Claude's `success`, Codex's, OpenCode's and the ACP runners'
 * `completed`, ACP's own `end_turn`, a turn imported from a Claude transcript, and a Claude slash
 * command the CLI answered without a model turn (closed by the runner's watchdog).
 */
const COMPLETED_STOP_REASONS = new Set(['success', 'completed', 'end_turn', 'imported', 'local_command'])
/** Native words of a stopped turn; Copilot and Grok end the whole turn on a refused permission. */
const INTERRUPTED_STOP_REASONS = new Set(['interrupted', 'cancelled', 'permission_denied'])

/**
 * Outcome a native stop reason implies: for journals written before `outcome` existed, and for
 * runners whose only knowledge of the end is that word. Any other word is a failure (`failed`,
 * Claude's `error_*`, `max_tokens`, `max_turn_requests`, `refusal`, Grok's `hook_blocked` and
 * `hook_stopped`, a word not seen yet): calling an unknown end completed would hide a failure.
 */
export function stopReasonOutcome(stopReason: string): TurnOutcome {
  if (COMPLETED_STOP_REASONS.has(stopReason)) return 'completed'
  if (INTERRUPTED_STOP_REASONS.has(stopReason)) return 'interrupted'
  return 'failed'
}

/** How a `turn.completed` ended. Readers go through this and never compare `stopReason` themselves. */
export function turnOutcome(event: { stopReason: string; outcome?: TurnOutcome | undefined }): TurnOutcome {
  return event.outcome ?? stopReasonOutcome(event.stopReason)
}

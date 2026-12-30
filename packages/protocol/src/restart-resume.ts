import { z } from 'zod'

/**
 * Sessions a restart or a crash of Sillage cut mid-turn. The server edition resumes them by itself
 * (feature `restartResume`); Desktop offers them, since opening the app the next day must not spend
 * quota unasked.
 */

/** Why a cut session waits for its owner instead of resuming by itself. */
export const restartResumeReasonSchema = z.enum([
  /** The account switched the automatic resume off, or this edition only offers it. */
  'manual',
  /** Sillage crashed several times in a short while: a resumed session may be what brings it down. */
  'crash_loop',
  /** Already resumed after a crash, and Sillage crashed again before anyone wrote in it. */
  'already_resumed',
  /** Sillage tried and could not send the message. */
  'failed',
  /** The added agent cannot start now: turned off, removed, not installed, or missing a secret or a sign-in. */
  'agent_unavailable',
  /** The added agent cannot reopen a session: resuming would send it the whole conversation again. */
  'conversation_resent',
])
export type RestartResumeReason = z.infer<typeof restartResumeReasonSchema>

/**
 * - `stopping`: the user stopped the current turn, even if the CLI has yet to confirm it;
 * - `cut`: noted while stopping or at recovery, not yet decided;
 * - `scheduled`: resumes with one of the next passes;
 * - `offered`: waits for its owner;
 * - `resumed`, `cancelled` (someone wrote, dismissed, replaced by a later cut) and `skipped` (not a
 *   session to resume) are final.
 */
export type RestartResumeStatus = 'stopping' | 'cut' | 'scheduled' | 'offered' | 'resumed' | 'cancelled' | 'skipped'

export interface RestartResumeDto {
  conversationId: string
  projectId: string | null
  title: string
  status: 'scheduled' | 'offered'
  /** Null while scheduled. */
  reason: RestartResumeReason | null
  cutAt: number
}

/** `conversationIds` absent: every session offered to the account. */
export const restartResumeBodySchema = z.object({ conversationIds: z.array(z.string().min(1).max(100)).min(1).max(500).optional() })
export type RestartResumeBody = z.infer<typeof restartResumeBodySchema>

export const RESTART_RESUMED_NOTICE = 'restart_resumed'

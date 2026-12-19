import type { ElicitationAnswer, PermissionDecision, PlanReview, QuestionAnswer } from '../agents/types.js'
import type { EventLog, PromptKind } from '../events/event-log.js'
import type { SessionManager } from './session-manager.js'

/** An answer to one of the four prompts an agent can open, tagged with the kind it answers. */
export type PromptReply =
  | { kind: 'permission'; decision: PermissionDecision }
  | { kind: 'question'; answer: QuestionAnswer }
  | { kind: 'plan'; review: PlanReview }
  | { kind: 'elicitation'; answer: ElicitationAnswer }

/**
 * Why a reply was not delivered: no prompt with this id is open in the journal, the open one is of
 * another kind, or the journal says open but no runner holds it any more (the session stopped, or
 * the CLI refused the answer).
 */
export type PromptReplyOutcome = { answered: true } | { answered: false; reason: 'not_open' } | { answered: false; reason: 'other_kind'; kind: PromptKind } | { answered: false; reason: 'gone' }

/**
 * Delivers a reply, the same way for the interface routes and the public API. What is pending
 * comes from the journal (invariant I2), for permissions as for the other three: the runner's own
 * map only says whether someone still listens. A reply of the wrong kind never reaches the runner,
 * so a permission answer cannot resolve a request that is a question.
 */
export async function replyToPrompt(
  log: Pick<EventLog, 'openPrompts'>,
  sessions: Pick<SessionManager, 'resolvePermission' | 'answerQuestion' | 'reviewPlan' | 'resolveElicitation'>,
  conversationId: string,
  requestId: string,
  reply: PromptReply,
): Promise<PromptReplyOutcome> {
  const open = log.openPrompts(conversationId).find((prompt) => prompt.requestId === requestId)
  if (!open) return { answered: false, reason: 'not_open' }
  if (open.kind !== reply.kind) return { answered: false, reason: 'other_kind', kind: open.kind }

  let answered: boolean
  switch (reply.kind) {
    case 'permission':
      answered = sessions.resolvePermission(conversationId, requestId, reply.decision)
      break
    case 'question':
      answered = await sessions.answerQuestion(conversationId, requestId, reply.answer)
      break
    case 'plan':
      answered = sessions.reviewPlan(conversationId, requestId, reply.review)
      break
    case 'elicitation':
      answered = sessions.resolveElicitation(conversationId, requestId, reply.answer)
      break
  }
  return answered ? { answered: true } : { answered: false, reason: 'gone' }
}

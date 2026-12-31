import { randomUUID } from 'node:crypto'
import type {
  AgentQuestion,
  ElicitationField,
  PermissionOption,
  PlanFollowUpOption,
} from '@sillage/protocol'
import { offeredApprovals } from '@sillage/protocol'
import { badRequest } from '../errors.js'
import type {
  ElicitationAnswer,
  PermissionDecision,
  PlanReview,
  QuestionAnswer,
  RunnerContext,
} from './types.js'

/** Default permission suggestions shared across CLIs: actions Sillage can replay rather than native choices retained in runner responses. */
export const PERMISSION_SUGGESTIONS: PermissionOption[] = [
  { id: 'allow-once', label: 'Autoriser', scope: 'once', behavior: 'allow' },
  { id: 'allow-session', label: 'Autoriser pour la session', scope: 'session', behavior: 'allow' },
  { id: 'deny', label: 'Refuser', scope: 'once', behavior: 'deny' },
]

/** Permission request details shown beyond tool names. */
export interface PermissionDetails {
  suggestions?: PermissionOption[]
  /** The suggestions are the agent's own choices: the answer is exactly one of them, never one close to it. */
  exact?: true
  toolName: string
  input: unknown
  /** CLI-provided labels when available, otherwise null. */
  title?: string | null
  description?: string | null
  displayName?: string | null
  /** Why the CLI asks, when it says (`PermissionItem.reason`). */
  reason?: string | null
  /** « Never ask » would have accepted it (`permission.requested`). */
  neverAskOffer?: true
}

/** MCP elicitation information shown to users. */
export interface ElicitationDetails {
  serverName: string
  mode: 'form' | 'url'
  message: string
  url: string | null
  fields: ElicitationField[]
  title: string | null
}

/**
 * What an answer stands for in a request; null when it names no choice of an `exact` one, or several.
 * There, a scope means that very scope: a session is never answered with a choice the agent keeps for
 * longer, nor the first of two picked for whoever answers.
 */
function settled({ exact, suggestions = PERMISSION_SUGGESTIONS }: PermissionDetails, { option, ...answer }: PermissionDecision): PermissionDecision | null {
  if (!exact) {
    // A wider scope the request did not offer (an API client, an old tab) is recorded as the once
    // the CLI will actually apply, so the journal does not promise an approval that lasts longer.
    if (answer.decision !== 'allowed' || answer.scope === 'once') return answer
    const scope = !offeredApprovals(suggestions).session ? 'once' : suggestions.some((choice) => choice.behavior === 'allow' && choice.scope === answer.scope) ? answer.scope : 'session'
    return { ...answer, scope }
  }
  const behavior = answer.decision === 'allowed' ? 'allow' : 'deny'
  const named = suggestions.filter((choice) => choice.behavior === behavior && (option === undefined ? choice.scope === answer.scope : choice.id === option))
  if (named.length === 1) return { ...answer, scope: named[0]!.scope, option: named[0]!.id }
  // Refusing stays possible whatever the choices: the agent then learns that none was made.
  return answer.decision === 'denied' && answer.scope === 'once' && option === undefined ? answer : null
}

/** Pending user requests and their shared lifecycle. Permissions, questions, elicitations and plans emit `*.requested`, enter `awaiting_input` when blocking, retain native response callbacks, then emit `*.resolved`, respond and return to `running` (`idle` with no turn open) once no blocking requests remain. Runner shutdown expires everything so CLIs never await impossible answers. Runners previously duplicated this except response payloads; now each supplies only `respond`. Null responses mean expiry without decisions. */
export class PendingInteractions {
  private readonly permissions = new Map<string, { details: PermissionDetails; respond: (decision: PermissionDecision | null) => void }>()
  private readonly questions = new Map<string, (answer: QuestionAnswer | null) => void>()
  private readonly nonBlocking = new Set<string>()
  private readonly questionDefinitions = new Map<string, AgentQuestion[]>()
  private readonly elicitations = new Map<string, (answer: ElicitationAnswer | null) => void>()
  private readonly plans = new Map<string, (review: PlanReview | null) => void>()

  /** `turnOpen`: whether the main thread is in a turn, which decides where an answer leaves the conversation. */
  constructor(private readonly ctx: RunnerContext, private readonly turnOpen: () => boolean) {}

  get hasBlocking(): boolean {
    return this.permissions.size > 0 || this.elicitations.size > 0 || this.plans.size > 0 ||
      [...this.questions.keys()].some((id) => !this.nonBlocking.has(id))
  }

  /**
   * After a request is settled. Prompts can outlive the turn: a background sub-agent asks once the
   * main thread rests, and `running` then had no `turn.completed` coming to clear it. Every message
   * sent from there was queued, and steering refused it for want of a turn.
   */
  private refreshStatus(): void {
    this.ctx.setStatus(this.hasBlocking ? 'awaiting_input' : this.turnOpen() ? 'running' : 'idle')
  }

  /** Codex also sends tool approvals on the MCP elicitation channel. */
  automaticPermission(toolName: string): PermissionDecision | null {
    return this.ctx.autoPermission?.(toolName) ?? null
  }

  requestPermission(
    details: PermissionDetails,
    respond: (decision: PermissionDecision | null) => void,
  ): string {
    // Decided by the conversation's rule: no card, no waiting. Answered once the caller has stored
    // the id, in the order an answer from the card would come.
    const automatic = this.automaticPermission(details.toolName)
    if (automatic) {
      queueMicrotask(() => respond(settled(details, automatic)))
      return randomUUID()
    }
    // The journal is the only record of the request: what is pending is read back from it
    // (`EventLog.openPrompts`), and the runner's map below holds who listens for the answer.
    const requestId = randomUUID()
    this.permissions.set(requestId, { details, respond })
    this.ctx.setStatus('awaiting_input')
    this.ctx.emit({
      type: 'permission.requested',
      requestId,
      toolName: details.toolName,
      input: details.input,
      title: details.title ?? null,
      description: details.description ?? null,
      displayName: details.displayName ?? null,
      ...(details.reason ? { reason: details.reason } : {}),
      ...(details.neverAskOffer ? { neverAskOffer: true as const } : {}),
      suggestions: details.suggestions ?? PERMISSION_SUGGESTIONS,
      ...(details.exact ? { exact: true } : {}),
    })
    return requestId
  }

  /** Throws when the answer names no choice of an `exact` request: it stays open, for one that does. */
  resolvePermission(requestId: string, answer: PermissionDecision): boolean {
    const pending = this.permissions.get(requestId)
    if (!pending) return false
    const { details, respond } = pending
    const decision = settled(details, answer)
    if (!decision) {
      // Quoted: a name or an ID could otherwise pass for another choice.
      const choices = (details.suggestions ?? []).map(({ id, label }) => `${JSON.stringify(label)} (${JSON.stringify(id)})`).join(' · ')
      throw badRequest('permission_choice_unavailable', 'The agent offers no such answer, and still waits. Its choices: {choices}.', { choices })
    }
    this.permissions.delete(requestId)

    this.ctx.emit({ type: 'permission.resolved', requestId, ...decision })
    respond(decision)
    this.refreshStatus()
    return true
  }

  requestQuestion(
    questions: AgentQuestion[],
    respond: (answer: QuestionAnswer | null) => void,
    blocking = true,
  ): string {
    const requestId = randomUUID()
    this.questions.set(requestId, respond)
    this.questionDefinitions.set(requestId, questions)
    if (!blocking) this.nonBlocking.add(requestId)
    else this.ctx.setStatus('awaiting_input')
    this.ctx.emit({ type: 'question.requested', requestId, questions, blocking })
    return requestId
  }

  resolveQuestion(requestId: string, answer: QuestionAnswer): boolean {
    const respond = this.questions.get(requestId)
    if (!respond) return false
    const definitions = this.questionDefinitions.get(requestId) ?? []
    if (answer.status === 'answered' && (
      definitions.some((question) => !answer.answers[question.id]?.some((value) => value.trim())) ||
      Object.keys(answer.answers).some((id) => !definitions.some((question) => question.id === id))
    )) return false
    this.questions.delete(requestId)
    this.questionDefinitions.delete(requestId)
    const blocking = !this.nonBlocking.delete(requestId)

    this.ctx.emit({
      type: 'question.resolved',
      requestId,
      status: answer.status,
      answers: answer.answers,
      decidedBy: answer.decidedBy,
    })
    respond(answer)
    if (blocking) this.refreshStatus()
    return true
  }

  requestElicitation(
    details: ElicitationDetails,
    respond: (answer: ElicitationAnswer | null) => void,
  ): string {
    const requestId = randomUUID()
    this.elicitations.set(requestId, respond)
    this.ctx.setStatus('awaiting_input')
    this.ctx.emit({
      type: 'elicitation.requested',
      requestId,
      serverName: details.serverName,
      mode: details.mode,
      message: details.message,
      url: details.url,
      fields: details.fields,
      title: details.title,
    })
    return requestId
  }

  resolveElicitation(requestId: string, answer: ElicitationAnswer): boolean {
    const respond = this.elicitations.get(requestId)
    if (!respond) return false
    this.elicitations.delete(requestId)

    this.ctx.emit({
      type: 'elicitation.resolved',
      requestId,
      status: answer.action,
      content: answer.content,
      decidedBy: answer.decidedBy,
    })
    respond(answer)
    this.refreshStatus()
    return true
  }

  requestPlanReview(
    details: { plan: string; followUpOptions: PlanFollowUpOption[] },
    respond: (review: PlanReview | null) => void,
  ): string {
    const requestId = randomUUID()
    this.plans.set(requestId, respond)
    this.ctx.setStatus('awaiting_input')
    this.ctx.emit({
      type: 'plan.review_requested',
      requestId,
      plan: details.plan,
      followUpOptions: details.followUpOptions,
    })
    return requestId
  }

  resolvePlanReview(requestId: string, review: PlanReview): boolean {
    const respond = this.plans.get(requestId)
    if (!respond) return false
    this.plans.delete(requestId)

    this.ctx.emit({
      type: 'plan.review_resolved',
      requestId,
      decision: review.decision,
      followUpMode: review.followUpMode,
      decidedBy: review.decidedBy,
    })
    respond(review)
    this.refreshStatus()
    return true
  }

  /** Stopping runners must never leave CLIs waiting forever for responses. */
  expireAll(): void {
    for (const id of [...this.questions.keys(), ...this.elicitations.keys(), ...this.plans.keys(), ...this.permissions.keys()]) {
      this.expire(id)
    }
  }

  /**
   * The CLI settled or cancelled this request itself while the session goes on: expires it, and the
   * conversation stops awaiting an answer nobody is asked for anymore.
   */
  withdraw(requestId: string): boolean {
    const blocking = this.hasBlocking
    if (!this.expire(requestId)) return false
    if (blocking) this.refreshStatus()
    return true
  }

  /** Closes only its own request, never neighboring requests; the caller sets the status (a turn ending, a runner stopping). */
  expire(requestId: string): boolean {
    const question = this.questions.get(requestId)
    if (question) {
      this.questions.delete(requestId)
      this.questionDefinitions.delete(requestId)
      this.nonBlocking.delete(requestId)
      this.ctx.emit({ type: 'question.resolved', requestId, status: 'expired', answers: {}, decidedBy: null })
      question(null)
      return true
    }
    const elicitation = this.elicitations.get(requestId)
    if (elicitation) {
      this.elicitations.delete(requestId)
      this.ctx.emit({ type: 'elicitation.resolved', requestId, status: 'expired', content: {}, decidedBy: null })
      elicitation(null)
      return true
    }
    const plan = this.plans.get(requestId)
    if (plan) {
      this.plans.delete(requestId)
      this.ctx.emit({ type: 'plan.review_resolved', requestId, decision: 'expired', followUpMode: null, decidedBy: null })
      plan(null)
      return true
    }
    const permission = this.permissions.get(requestId)
    if (permission) {
      this.permissions.delete(requestId)
      this.ctx.emit({ type: 'permission.resolved', requestId, decision: 'expired', scope: 'once', decidedBy: null })
      permission.respond(null)
      return true
    }
    return false
  }
}

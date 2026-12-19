import { randomUUID } from 'node:crypto'
import type { SillageEvent } from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { Refusal } from '../errors.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'

type OfferedEvent = Extract<SillageEvent, { type: 'user_browser.offered' }>

/** Beyond this, the explanation belongs in the agent's reply, not on the card. */
const MAX_PURPOSE_CHARS = 300

/** Agent-facing refusals returned verbatim. */
export class UserBrowserOfferRefusal extends Refusal {}

/** The open offer of a conversation, if any. */
export function pendingOffer(log: EventLog, conversationId: string): OfferedEvent | null {
  const resolved = new Set<string>()
  for (const entry of log.latest(conversationId, ['user_browser.offered', 'user_browser.resolved'], 20)) {
    const event = entry.event
    if (event.type === 'user_browser.resolved') resolved.add(event.requestId)
    else if (event.type === 'user_browser.offered' && !resolved.has(event.requestId)) return event
  }
  return null
}

/**
 * Agents' offers to set up the user's browser (`offer_user_browser`): a card in the conversation
 * walks the user through the extension, and linking a browser lets every conversation of that
 * account waiting on an offer go on with the tools. Non-blocking like a decision.
 */
export class UserBrowserOffers {
  /** Waiting offers by conversation. Lost on restart: the card then still offers to dismiss. */
  private readonly waiting = new Map<string, { requestId: string; userId: string }>()

  constructor(
    private readonly log: EventLog,
    private readonly sessions: Pick<SessionManager, 'sendMessage' | 'reloadConfig' | 'notifyRequest'>,
    private readonly logger: Logger = subsystemLogger('user-browser'),
  ) {}

  offer(conversation: { id: string; userId: string }, payload: Record<string, unknown>): string {
    if (pendingOffer(this.log, conversation.id)) {
      throw new UserBrowserOfferRefusal('The offer is already shown in this conversation. Wait for the user\'s answer, which arrives as a message.')
    }
    const purpose = typeof payload.purpose === 'string' ? payload.purpose.trim() : ''
    if (purpose.length > MAX_PURPOSE_CHARS) throw new UserBrowserOfferRefusal(`\`purpose\` is limited to ${MAX_PURPOSE_CHARS} characters.`)
    const event: OfferedEvent = { type: 'user_browser.offered', requestId: randomUUID(), purpose: purpose || null }
    this.log.append(conversation.id, event)
    // Appended outside a runner, so the usual emit path would not notify an absent user.
    this.sessions.notifyRequest(conversation.id, event)
    this.waiting.set(conversation.id, { requestId: event.requestId, userId: conversation.userId })
    return [
      'The offer is shown to the user in this conversation: installing the Sillage extension takes them a minute.',
      'Do not wait for it: end your turn or continue independent work. You will receive a message once a browser is linked; the `user-browser` tools reach you when the session restarts after that turn.',
    ].join(' ')
  }

  /** A browser was just linked to the account: its conversations waiting on an offer go on. */
  async linked(userId: string, label: string): Promise<void> {
    for (const [conversationId, offer] of [...this.waiting]) {
      if (offer.userId !== userId) continue
      this.waiting.delete(conversationId)
      this.log.append(conversationId, { type: 'user_browser.resolved', requestId: offer.requestId, outcome: 'linked', label })
      await this.sessions.reloadConfig(conversationId).catch(() => undefined)
      await this.notify(conversationId, [
        '[Sillage — browser linked]',
        '',
        `The user linked their browser (${label}). The \`user-browser\` tools reach you when the session restarts at the end of this turn; continue the task with them then.`,
      ])
    }
  }

  /** The user does not want it now: the card closes and the agent goes on without. */
  async dismiss(conversationId: string, requestId: string): Promise<boolean> {
    const pending = pendingOffer(this.log, conversationId)
    if (!pending || pending.requestId !== requestId) return false
    this.waiting.delete(conversationId)
    this.log.append(conversationId, { type: 'user_browser.resolved', requestId, outcome: 'dismissed', label: null })
    await this.notify(conversationId, [
      '[Sillage — browser offer declined]',
      '',
      'The user does not want to set up their browser for now. Continue without it, and do not offer it again unless they ask.',
    ])
    return true
  }

  private async notify(conversationId: string, lines: string[]): Promise<void> {
    try {
      await this.sessions.sendMessage(conversationId, randomUUID(), lines.join('\n'))
    } catch (err) {
      // The card is already resolved; a message lost to a stopped session is not a failure.
      this.logger.info({ err, conversationId }, 'agent not told of the answer to its browser offer')
    }
  }
}

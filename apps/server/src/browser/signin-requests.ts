import { randomUUID } from 'node:crypto'
import { addressWithScheme, type SillageEvent } from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'
import type { SessionManager } from '../sessions/session-manager.js'
import type { BrowserManager } from './manager.js'
import { Refusal } from '../errors.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'

type Requested = Extract<SillageEvent, { type: 'browser.signin_requested' }>

/** Beyond this, the explanation belongs in the agent's reply, not on the card. */
const MAX_REASON_CHARS = 300

/** Agent-facing refusals returned verbatim. */
export class BrowserSigninRefusal extends Refusal {}

/** The open sign-in request of a conversation, if any. */
export function pendingSignin(log: EventLog, conversationId: string): Requested | null {
  const resolved = new Set<string>()
  for (const entry of log.latest(conversationId, ['browser.signin_requested', 'browser.signin_resolved'], 20)) {
    const event = entry.event
    if (event.type === 'browser.signin_resolved') resolved.add(event.requestId)
    else if (event.type === 'browser.signin_requested' && !resolved.has(event.requestId)) return event
  }
  return null
}

/**
 * Agents asking the user to sign in to a site in their Sillage browser (`request_browser_signin`,
 * card #234): a login form, a company's single sign-on, a second factor or a bot check, which an
 * agent should neither type passwords into nor try to pass. A card in the conversation opens the
 * panel on the page, where the person takes the hand; their answer reaches the agent as a message.
 * Non-blocking, like an offer to set up the extension: the agent ends its turn meanwhile.
 */
export class BrowserSigninRequests {
  constructor(
    private readonly log: EventLog,
    private readonly sessions: Pick<SessionManager, 'sendMessage' | 'notifyRequest'>,
    private readonly browsers: BrowserManager,
    private readonly logger: Logger = subsystemLogger('browser'),
  ) {}

  async request(conversation: { id: string }, payload: Record<string, unknown>): Promise<string> {
    if (pendingSignin(this.log, conversation.id)) {
      throw new BrowserSigninRefusal('The user is already asked to sign in in this conversation. End your turn: their answer arrives as a message.')
    }
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : ''
    if (reason.length > MAX_REASON_CHARS) throw new BrowserSigninRefusal(`\`reason\` is limited to ${MAX_REASON_CHARS} characters.`)
    const given = typeof payload.url === 'string' ? payload.url.trim() : ''
    let url: string | null = null
    let site = typeof payload.site === 'string' ? payload.site.trim().slice(0, 253) : ''
    if (given) {
      let parsed: URL
      try {
        parsed = new URL(addressWithScheme(given))
      } catch {
        throw new BrowserSigninRefusal('`url` is not a web address.')
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new BrowserSigninRefusal('`url` must be an http or https address.')
      url = parsed.toString()
      site ||= parsed.hostname
    }
    if (!site) throw new BrowserSigninRefusal('Give the page to sign in on (`url`), or at least the site (`site`).')
    // Opened in the conversation's browser, its agent's: the person signs in where the agent works.
    if (url) await this.browsers.openFor(this.browsers.agentOwner(conversation.id), conversation.id, url)
    const event: Requested = { type: 'browser.signin_requested', requestId: randomUUID(), site, url, reason: reason || null }
    this.log.append(conversation.id, event)
    // Appended outside a runner, so the usual emit path would not notify an absent user.
    this.sessions.notifyRequest(conversation.id, event)
    return [
      `The user is asked, in this conversation, to sign in to ${site}${url ? ', on the page now open in a tab of your browser (`browser_tabs` lists it)' : ''}.`,
      'End your turn now: their answer arrives as a message once they are done. Never ask for their password nor type it yourself.',
    ].join(' ')
  }

  /** The person answered the card: signed in, or not now. The agent learns it with a message. */
  async resolve(conversationId: string, requestId: string, outcome: 'done' | 'dismissed'): Promise<boolean> {
    const pending = pendingSignin(this.log, conversationId)
    if (!pending || pending.requestId !== requestId) return false
    this.log.append(conversationId, { type: 'browser.signin_resolved', requestId, outcome })
    // Whatever they did by hand is done: the agent may act in the page again.
    this.browsers.releaseControl(conversationId)
    const lines = outcome === 'done'
      ? ['[Sillage — signed in]', '', `The user says they signed in to ${pending.site} in your browser. Check the page with \`browser_snapshot\`, then continue the task.`]
      : ['[Sillage — sign-in declined]', '', `The user will not sign in to ${pending.site} now. Continue without it, or tell them what you cannot do without it.`]
    try {
      await this.sessions.sendMessage(conversationId, randomUUID(), lines.join('\n'))
    } catch (err) {
      // The card is resolved; a message lost to a stopped session is not a failure.
      this.logger.info({ err, conversationId }, 'agent not told of the sign-in')
    }
    return true
  }
}

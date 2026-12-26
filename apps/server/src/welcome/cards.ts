import { randomUUID } from 'node:crypto'
import { personalWorkspaceRoot } from '../conversations/personal-workspaces.js'
import type { ConversationRow } from '@sillage/db'
import {
  MAX_INSTRUCTIONS_CHARS,
  agentDefaultOf,
  welcomeCardSchema,
  type InstanceProfile,
  type ResolveWelcomeCardBody,
  type SillageEvent,
  type StartWelcomeBody,
  type WelcomeCard,
} from '@sillage/protocol'
import type { AgentRegistry } from '../agents/registry.js'
import { createConversation } from '../conversations/create.js'
import type { AppEvents } from '../events/app-events.js'
import type { EventLog } from '../events/event-log.js'
import { instanceCapabilities } from '../instance/profile.js'
import type { AppContext } from '../context.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { readUserSettings, writeOnboarding } from '../settings/user-settings.js'
import { readerConfig, welcomeConfig } from './policy.js'
import { Refusal } from '../errors.js'

type Requested = Extract<SillageEvent, { type: 'welcome.card_requested' }>

/** Agent-facing refusals returned verbatim. */
export class WelcomeRefusal extends Refusal {}

/** What the agent is told each card does, after showing it. */
const CARD_PURPOSE: Record<WelcomeCard, string> = {
  profile: 'what kind of user they are',
  appearance: 'their theme, ambience and text size',
  work: 'how much agents ask before acting',
  features: 'an overview of what Sillage can do, preset from their profile, with nothing to decide',
  projects: 'where new projects keep their instructions and memory',
  instructions: 'their personal instructions, from your draft',
  address: 'the address this Sillage is reached at, how to install it on a phone and their notifications',
  remote: 'reaching this computer from their other devices',
  recap: 'what was set, leading to their first project',
}

/** Open cards of a welcome conversation, newest first: normally one, the one being answered. */
export function pendingWelcomeCards(log: EventLog, conversationId: string): Requested[] {
  const resolved = new Set<string>()
  const pending: Requested[] = []
  for (const entry of log.latest(conversationId, ['welcome.card_requested', 'welcome.card_resolved'], 40)) {
    const event = entry.event
    if (event.type === 'welcome.card_resolved') resolved.add(event.requestId)
    else if (event.type === 'welcome.card_requested' && !resolved.has(event.requestId)) pending.push(event)
  }
  return pending
}

/**
 * The welcome conversation (card 285): a personal discussion where an agent sets Sillage up with
 * the person. Sillage opens it with its own greeting and the profile card, so the first screen
 * costs nothing and appears at once; the CLI starts with the person's first answer.
 */
export class WelcomeConversations {
  constructor(
    private readonly ctx: AppContext,
    private readonly log: EventLog,
    private readonly sessions: SessionManager,
    private readonly events: AppEvents,
    private readonly registry: Pick<AgentRegistry, 'adapter'>,
    private readonly profile: InstanceProfile,
  ) {}

  /** The account's own defaults for the chosen CLI, made to ask before acting (`welcomeConfig`). */
  async start(userId: string, body: StartWelcomeBody): Promise<ConversationRow> {
    const defaults = readerConfig(agentDefaultOf(readUserSettings(this.ctx.db, userId).agentDefaults, body.agent))
    this.sessions.assertCliEnabled(body.agent)
    const config = await this.registry.adapter(body.agent).resolveDefaults(welcomeConfig(defaults))
    const row = await createConversation({ db: this.ctx.db, sessions: this.sessions, events: this.events }, {
      projectId: null,
      workspaceRoot: personalWorkspaceRoot(this.ctx.config.paths.data),
      userId,
      agent: body.agent,
      config,
      worktreeId: null,
      cardId: null,
      title: body.title,
      origin: null,
      welcome: true,
    })
    this.log.append(row.id, { type: 'welcome.card_requested', requestId: randomUUID(), card: 'profile', content: null, opening: true })
    // The first run ends here: the conversation takes over from its agents step.
    const { onboarding } = readUserSettings(this.ctx.db, userId)
    if (onboarding.pending) writeOnboarding(this.ctx.db, userId, { ...onboarding, pending: false, step: 0 })
    return row
  }

  /**
   * `show_welcome_card`. A new card closes the one left unanswered: the person may have typed
   * instead of answering, and the agent moves on with them.
   */
  post(conversation: Pick<ConversationRow, 'id' | 'welcome'>, isAdmin: boolean, payload: Record<string, unknown>): string {
    if (!conversation.welcome) throw new WelcomeRefusal('This tool works in the welcome conversation only.')
    const parsed = welcomeCardSchema.safeParse(payload.card)
    if (!parsed.success) throw new WelcomeRefusal(`\`card\` must be one of: ${welcomeCardSchema.options.join(', ')}.`)
    const card = parsed.data
    if (card === 'address' && this.profile !== 'server') {
      throw new WelcomeRefusal('The address card exists in hosted Sillage only: skip that step.')
    }
    if (card === 'remote' && (!instanceCapabilities(this.profile).remoteAccess || !isAdmin)) {
      throw new WelcomeRefusal('The remote access card exists in Sillage Desktop only: skip that step.')
    }
    let content: string | null = null
    if (card === 'instructions') {
      content = typeof payload.content === 'string' ? payload.content.trim() : ''
      if (!content) throw new WelcomeRefusal('The instructions card needs your draft as `content`, in Markdown.')
      if (content.length > MAX_INSTRUCTIONS_CHARS) throw new WelcomeRefusal(`\`content\` is limited to ${MAX_INSTRUCTIONS_CHARS} characters; keep personal instructions short.`)
    }
    for (const open of pendingWelcomeCards(this.log, conversation.id)) {
      this.log.append(conversation.id, { type: 'welcome.card_resolved', requestId: open.requestId, outcome: 'superseded', summary: null })
    }
    this.log.append(conversation.id, { type: 'welcome.card_requested', requestId: randomUUID(), card, content, opening: false })
    return `The ${card} card is shown (${CARD_PURPOSE[card]}), under everything you write in this turn; do not restate what it shows. If you have not yet said what it is for, say it in one short sentence; otherwise write nothing more. Then end your turn: the person's answer arrives as their next message.`
  }

  /**
   * The person answered a card from the interface, which has already saved what it sets through
   * the usual routes. Their message, written by the interface in its language, goes to the agent.
   */
  async resolve(conversationId: string, requestId: string, body: ResolveWelcomeCardBody): Promise<boolean> {
    if (!pendingWelcomeCards(this.log, conversationId).some((card) => card.requestId === requestId)) return false
    // Sent first: a CLI that fails to start leaves the card open, to answer again.
    if (body.message) await this.sessions.sendMessage(conversationId, randomUUID(), body.message)
    this.log.append(conversationId, { type: 'welcome.card_resolved', requestId, outcome: body.outcome, summary: body.message ?? null })
    return true
  }
}

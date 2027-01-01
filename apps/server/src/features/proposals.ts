import { randomUUID } from 'node:crypto'
import type { Db } from '@sillage/db'
import {
  MAX_FEATURE_PROPOSAL_REASON_CHARS,
  featureExists,
  featureOn,
  featureSpec,
  isFeatureId,
  proposableFeatures,
  type FeatureId,
  type FeatureSetup,
  type InstanceProfile,
  type SillageEvent,
  type UserSettingsDto,
} from '@sillage/protocol'
import type { EventLog } from '../events/event-log.js'
import { instanceCapabilities } from '../instance/profile.js'
import { readUserSettings, writeFeatures } from '../settings/user-settings.js'
import { Refusal } from '../errors.js'

type ProposedEvent = Extract<SillageEvent, { type: 'feature.proposed' }>

/** Agent-facing refusals returned verbatim. */
export class FeatureProposalRefusal extends Refusal {}

/** How far back a conversation's offers are read: far more than one conversation makes. */
const HISTORY = 200

/**
 * What agents are told about the features they may offer, in English like all model-facing text:
 * enough to recognise when one would help, not a manual.
 */
export const FEATURE_PURPOSES: Record<FeatureId, string> = {
  machines: 'following sessions on another Sillage instance',
  pullRequests: 'reading and reviewing GitHub pull requests across repositories',
  benchmarks: 'compare CLIs and models on the same task',
  radio: 'music while they work',
  consumption: 'tokens and cost by day, CLI and project',
  services: 'apps agents keep running on this machine',
  resources: "this machine's memory, processor and disk",
  voice: 'dictating messages and talking with agents',
  news: 'AI headlines while an agent works',
  sharing: 'exporting a conversation or sharing it as a link',
  sideQuestion: 'asking the agent something without interrupting it',
  threadGoals: 'setting and pausing an objective for Codex with an optional token budget',
  handoff: 'continuing a conversation in another CLI',
  compact: "compacting a long conversation's context",
  mcp: "the conversation's MCP servers, in the composer and panel",
  skills: 'browsing and inserting skills from the composer',
  board: "a project's work as cards",
  schedules: 'scheduled tasks and webhook automations',
  previews: 'the apps agents start, opened in the panel',
  agentBrowser: 'watching the browser agents work in',
  git: 'changes and commits in the panel',
  backgroundAgents: 'sub-agents and background tasks in the panel',
  terminals: 'terminals and one-click project actions',
  worktrees: 'separate working copies for parallel sessions',
  usageResume: 'resuming after a usage limit',
  restartResume: 'resuming the sessions a Sillage restart cut',
  pullRequestWatch: 'watching GitHub pull requests and resuming their sessions',
  phoneNotifications: 'notifications on their devices',
  userBrowser: 'agents working in their own browser',
}

/**
 * The line agents get when the person has features off by their profile's preset: what they may
 * offer back with `propose_feature`. Null when there is nothing to offer.
 */
export function proposableFeaturesNote(features: readonly FeatureId[]): string | null {
  if (features.length === 0) return null
  const list = features.map((id) => `${id} (${FEATURE_PURPOSES[id]})`).join(', ')
  return `Off in this person's Sillage interface because of the profile they gave, not by their own choice: ${list}. When one would clearly help with what they ask, offer it once with \`propose_feature\`; never for its own sake.`
}

/**
 * Agents' offers to turn on a feature that is off in the person's interface (`propose_feature`,
 * card 285). Only features off by the profile's preset can be offered: one the person switched off
 * themselves stays off. Answering sets the switch either way, so a declined feature is not offered
 * again. A feature the person asks for in their own words (`asked`) is turned on at once, whoever
 * switched it off: the card only says so. Stateless: the open offers live in the journal.
 */
/** What else must follow a switch: the account's open windows, the news feeds. */
export interface FeatureProposalHooks {
  /** Tells the account's open windows to reread their settings. */
  settingsChanged?: (userId: string) => void
  /** The news just came on: its feeds are fetched now rather than at the next hourly round. */
  newsOn?: () => void
  /** Whether what a feature needs is in place, as Settings › Features judges it (`setup.ts`). */
  setupReady?: (userId: string, setup: FeatureSetup) => boolean
}

/** What a feature still lacks, told to the agent so it never calls it ready. */
const SETUP_NEEDS: Record<FeatureSetup, string> = {
  machines: 'link another installation in Settings > Linked machines',
  voice: 'a speech service with its API key, set for the whole instance by an administrator, who may be them',
  git: 'a Git access token',
  push: 'this device allowed to receive notifications',
  extension: 'the Sillage extension, installed and linked in their browser',
  agentBrowser: 'the browser tools, switched on for the whole instance by an administrator, who may be them',
}

/** Told to the agent once a feature it was asked for is on, where something remains to know. */
const AFTER_ASKED: Partial<Record<FeatureId, string>> = {
  news: 'Its sources are chosen in the news section of Settings.',
  usageResume: 'How long it waits at most, and the message it sends, are in the usage limits section of Settings.',
}

/**
 * Where a card shows depends on the conversation (after the turn in the welcome one, where it was
 * posted elsewhere), and agents cannot see it: the fourth audit read « the card above » for one
 * placed below.
 */
const NO_PLACE = 'Point to the card by what it does, never by where it is (above, below): you cannot see where it shows.'

export class FeatureProposals {
  constructor(
    private readonly db: Db,
    private readonly log: EventLog,
    private readonly profile: InstanceProfile,
    private readonly hooks: FeatureProposalHooks = {},
  ) {}

  /** What this account's sessions may offer, for their tools and their context. */
  proposable(userId: string): FeatureId[] {
    return proposableFeatures(readUserSettings(this.db, userId), instanceCapabilities(this.profile))
  }

  propose(conversation: { id: string; userId: string }, payload: Record<string, unknown>): string {
    const feature = payload.feature
    if (!isFeatureId(feature)) throw new FeatureProposalRefusal('`feature` must be one of the features your context lists as off.')
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : ''
    if (reason.length > MAX_FEATURE_PROPOSAL_REASON_CHARS) {
      throw new FeatureProposalRefusal(`\`reason\` is limited to ${MAX_FEATURE_PROPOSAL_REASON_CHARS} characters.`)
    }
    const settings = readUserSettings(this.db, conversation.userId)
    const capabilities = instanceCapabilities(this.profile)
    if (!featureExists(feature, capabilities)) throw new FeatureProposalRefusal('This Sillage does not have it: do not offer it.')
    if (featureOn(settings, feature)) return 'It is already on in their interface.'
    if (payload.asked === true) {
      const { newsOn } = writeFeatures(this.db, conversation.userId, { [feature]: true })
      if (newsOn) this.hooks.newsOn?.()
      this.log.append(conversation.id, { type: 'feature.enabled', requestId: randomUUID(), feature })
      this.hooks.settingsChanged?.(conversation.userId)
      const after = AFTER_ASKED[feature] ? ` ${AFTER_ASKED[feature]}` : ''
      const setup = featureSpec(feature).setup
      const ready = setup && this.hooks.setupReady ? this.hooks.setupReady(conversation.userId, setup) : null
      if (setup && ready === false) {
        return `It is on in their interface, but it does nothing yet: it needs ${SETUP_NEEDS[setup]}. The card in this conversation has a button that sets it up. ${NO_PLACE} Do not call it ready: say in one sentence that it is on and what it still needs.${after}`
      }
      if (setup && ready === null) {
        return `It is on in their interface now. It may still need ${SETUP_NEEDS[setup]}: the card in this conversation sets it up if so. ${NO_PLACE}${after} Say it is done in one sentence.`
      }
      return `It is on in their interface now and ready to use. ${NO_PLACE}${after} Say it is done in one sentence.`
    }
    if (feature === 'news' || feature === 'usageResume') {
      throw new FeatureProposalRefusal('That one is not offered: turn it on only when they ask for it (`asked`).')
    }
    if (!proposableFeatures(settings, capabilities).includes(feature)) throw new FeatureProposalRefusal('They switched it off themselves: do not offer it.')
    if (this.offers(conversation.id).some((event) => event.feature === feature)) {
      throw new FeatureProposalRefusal('You already offered it in this conversation: do not offer it again.')
    }
    this.log.append(conversation.id, { type: 'feature.proposed', requestId: randomUUID(), feature, reason: reason || null })
    return `The offer is on a card in this conversation: they turn the feature on there, or decline it. ${NO_PLACE} You are not told their answer; go on without waiting for it.`
  }

  /** The owner answered: the switch is set either way. Null when the offer is no longer open. */
  resolve(conversationId: string, userId: string, requestId: string, outcome: 'accepted' | 'declined'): UserSettingsDto | null {
    const offer = this.offers(conversationId).find((event) => event.requestId === requestId)
    if (!offer || !this.open(conversationId, requestId) || !isFeatureId(offer.feature)) return null
    writeFeatures(this.db, userId, { [offer.feature]: outcome === 'accepted' })
    this.log.append(conversationId, { type: 'feature.proposal_resolved', requestId, outcome })
    this.hooks.settingsChanged?.(userId)
    return readUserSettings(this.db, userId)
  }

  private offers(conversationId: string): ProposedEvent[] {
    return this.log.latest(conversationId, ['feature.proposed'], HISTORY)
      .map((entry) => entry.event)
      .filter((event): event is ProposedEvent => event.type === 'feature.proposed')
  }

  private open(conversationId: string, requestId: string): boolean {
    return !this.log.latest(conversationId, ['feature.proposal_resolved'], HISTORY)
      .some((entry) => entry.event.type === 'feature.proposal_resolved' && entry.event.requestId === requestId)
  }
}

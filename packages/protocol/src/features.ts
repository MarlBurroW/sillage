import { z } from 'zod'
import type { InstanceCapabilities } from './instance.js'
import { WELCOME_PROFILES, type WelcomeProfile } from './welcome-cards.js'

/**
 * Features an account can switch off (card 285). An off feature leaves the account's interface
 * everywhere it shows, the search included, and comes back from Settings › Features. It changes
 * what the person sees, not what agents can do: they keep their tools. The exceptions act on the
 * account's behalf: `userBrowser` (the agents' access to the person's own browser),
 * `phoneNotifications` (pushes to their devices), `usageResume` and `restartResume`, plus
 * `pullRequestWatch`.
 *
 * Until the person sets a switch, the profile they gave in the welcome conversation decides
 * (`preset`); an account without one keeps everything on, as before. A feature off by its preset
 * alone can be offered back by an agent (`propose_feature`); one the person switched off
 * themselves never is.
 */
export const FEATURE_GROUPS = ['spaces', 'conversation', 'projects', 'background'] as const
export type FeatureGroup = (typeof FEATURE_GROUPS)[number]

/**
 * What a feature may still need once on, set up from its row in Settings › Features or on the
 * card of an agent offering it.
 */
export const FEATURE_SETUPS = ['voice', 'git', 'push', 'extension', 'agentBrowser', 'machines'] as const
export type FeatureSetup = (typeof FEATURE_SETUPS)[number]

interface FeatureSpec {
  group: FeatureGroup
  /**
   * Profiles it is on for until the person sets it. `news` and `usageResume` keep the switch of
   * their own setting instead, off unless turned on.
   */
  preset: readonly WelcomeProfile[]
  /** The instance capability without which the feature does not exist at all. */
  requires?: keyof InstanceCapabilities
  setup?: FeatureSetup
}

const EVERYONE = WELCOME_PROFILES
const TECHNICAL = ['developer', 'technical'] as const
const DEVELOPER = ['developer'] as const
const NOBODY = [] as const

/** In display order, group by group. */
export const FEATURES = {
  machines: { group: 'spaces', preset: NOBODY, setup: 'machines' },
  pullRequests: { group: 'spaces', preset: DEVELOPER, setup: 'git' },
  benchmarks: { group: 'spaces', preset: DEVELOPER },
  radio: { group: 'spaces', preset: NOBODY },
  consumption: { group: 'spaces', preset: TECHNICAL },
  services: { group: 'spaces', preset: TECHNICAL },
  resources: { group: 'spaces', preset: DEVELOPER },

  voice: { group: 'conversation', preset: NOBODY, setup: 'voice' },
  news: { group: 'conversation', preset: NOBODY },
  sharing: { group: 'conversation', preset: EVERYONE },
  sideQuestion: { group: 'conversation', preset: TECHNICAL },
  threadGoals: { group: 'conversation', preset: TECHNICAL },
  handoff: { group: 'conversation', preset: TECHNICAL },
  compact: { group: 'conversation', preset: DEVELOPER },
  mcp: { group: 'conversation', preset: TECHNICAL },
  skills: { group: 'conversation', preset: TECHNICAL },

  board: { group: 'projects', preset: EVERYONE },
  schedules: { group: 'projects', preset: EVERYONE },
  previews: { group: 'projects', preset: EVERYONE },
  agentBrowser: { group: 'projects', preset: EVERYONE, setup: 'agentBrowser' },
  git: { group: 'projects', preset: TECHNICAL, setup: 'git' },
  backgroundAgents: { group: 'projects', preset: TECHNICAL },
  terminals: { group: 'projects', preset: DEVELOPER },
  worktrees: { group: 'projects', preset: DEVELOPER },

  // Off unless asked for: a resume nobody wanted spends quota behind the person's back. Sillage
  // offers it when a limit stops one of their sessions.
  usageResume: { group: 'background', preset: NOBODY },
  // On for everyone: a session Sillage itself cut was already wanted. Desktop only offers it.
  restartResume: { group: 'background', preset: EVERYONE, requires: 'automaticRestartResume' },
  pullRequestWatch: { group: 'background', preset: EVERYONE, setup: 'git' },
  // On for everyone: enrolling a device, or linking a browser, must be enough on its own.
  phoneNotifications: { group: 'background', preset: EVERYONE, requires: 'webPush', setup: 'push' },
  userBrowser: { group: 'background', preset: EVERYONE, setup: 'extension' },
} as const satisfies Record<string, FeatureSpec>

export type FeatureId = keyof typeof FEATURES
export const FEATURE_IDS = Object.keys(FEATURES) as FeatureId[]
export const featureIdSchema = z.enum(FEATURE_IDS as [FeatureId, ...FeatureId[]])

export const featureSpec = (id: FeatureId): FeatureSpec => FEATURES[id]

/**
 * The switches the person set themselves. Absent means the profile's preset decides, so a feature
 * added later starts as its preset says; `news` and `usageResume` are never stored here, they keep
 * their own settings' switch.
 */
export type FeatureSwitches = Partial<Record<FeatureId, boolean>>

export const isFeatureId = (id: unknown): id is FeatureId => typeof id === 'string' && Object.hasOwn(FEATURES, id)

/** Stored switches, with those of features since removed dropped rather than refused. */
export const storedFeatureSwitchesSchema = z.record(z.string().max(40), z.boolean())
  .transform((switches): FeatureSwitches => Object.fromEntries(Object.entries(switches).filter(([id]) => isFeatureId(id))))

/**
 * What `featureOn` reads: the switches, the profile behind the presets, and the two features that
 * had a setting of their own first.
 */
export interface FeatureSettings {
  features: FeatureSwitches | null
  news: { enabled: boolean }
  usageLimitResume: { enabled: boolean }
  onboarding: { answers: { profile: WelcomeProfile | null } }
}

/** Whether a profile starts with the feature on; without a profile, everything is. */
export function presetOn(profile: WelcomeProfile | null, id: FeatureId): boolean {
  return profile === null || featureSpec(id).preset.includes(profile)
}

/** Whether the account has this feature on. Edition comes on top: see `featureExists`. */
export function featureOn(settings: FeatureSettings, id: FeatureId): boolean {
  if (id === 'news') return settings.news.enabled
  if (id === 'usageResume') return settings.usageLimitResume.enabled
  return settings.features?.[id] ?? presetOn(settings.onboarding.answers.profile, id)
}

/**
 * The settings with these switches applied, `news` and `usageResume` to their own settings. The
 * server writes this, and the interface shows it before the server answers.
 */
export function withFeatureSwitches<T extends FeatureSettings>(settings: T, patch: FeatureSwitches): T {
  const { news, usageResume, ...switches } = patch
  return {
    ...settings,
    features: { ...settings.features, ...switches },
    ...(news === undefined ? {} : { news: { ...settings.news, enabled: news } }),
    ...(usageResume === undefined ? {} : { usageLimitResume: { ...settings.usageLimitResume, enabled: usageResume } }),
  }
}

/** Whether the feature exists on this instance at all; one that does not is never listed. */
export function featureExists(id: FeatureId, capabilities: InstanceCapabilities | undefined): boolean {
  const required = featureSpec(id).requires
  return !required || (capabilities?.[required] ?? true)
}

/**
 * Features off in the person's interface, whoever switched them off: while one is, agents get
 * `propose_feature`, and turn any feature on when the person asks for it (`asked`). `news` and
 * `usageResume` can be asked for too, but do not count here: off for everyone until asked for, they
 * would put the tool in every session.
 */
export function requestableFeatures(settings: FeatureSettings, capabilities: InstanceCapabilities | undefined): FeatureId[] {
  return FEATURE_IDS.filter((id) => id !== 'news' && id !== 'usageResume' && featureExists(id, capabilities) && !featureOn(settings, id))
}

/**
 * What an agent may offer on its own initiative (`propose_feature`): off by the profile's preset
 * alone, never set by the person. A refused offer sets the switch, so it is not made again.
 */
export function proposableFeatures(settings: FeatureSettings, capabilities: InstanceCapabilities | undefined): FeatureId[] {
  return requestableFeatures(settings, capabilities).filter((id) => settings.features?.[id] === undefined)
}

/** The agent's sentence on an offer's card; anything longer belongs in its reply. */
export const MAX_FEATURE_PROPOSAL_REASON_CHARS = 300

/** The owner's answer to an agent's offer, from its card. */
export const resolveFeatureProposalBodySchema = z.object({ outcome: z.enum(['accepted', 'declined']) })
export type ResolveFeatureProposalBody = z.infer<typeof resolveFeatureProposalBodySchema>

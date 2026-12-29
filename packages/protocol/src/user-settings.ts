import { DEFAULT_NEWS_PREFERENCES, newsPreferencesSchema, type NewsPreferences } from './news.js'
import { z } from 'zod'
import { MAX_RADIO_URL_CHARS, youtubeVideoId } from './radio.js'
import { DEFAULT_SEARCH_ENGINE, searchEngineSchema, type SearchEngine } from './browser.js'
import { DEFAULT_VOICE_PREFS, voicePrefsSchema, type VoicePrefs } from './voice.js'
import { agentKindSchema, builtinAgentSchema, type AcpAgentKey, type AgentKind, type BuiltinAgent } from './events.js'
import { instructionsModeSchema } from './instructions.js'
import { memoryModeSchema, type MemoryMode } from './memory.js'
import { DEFAULT_NOTIFICATION_PREFS, notificationPrefsSchema, type NotificationPrefs } from './notifications.js'
import { DEFAULT_USAGE_LIMIT_RESUME, usageLimitResumePrefsSchema, type UsageLimitResumePrefs } from './usage-limit-resume.js'
import { MAX_SESSION_VIEWS, sessionViewSchema, type SessionView } from './session-query.js'
import { CARD_COLUMNS, cardColumnSchema, type CardColumn } from './cards.js'
import { isTimeZone } from './time-zone.js'
import { featureIdSchema, storedFeatureSwitchesSchema, type FeatureSwitches } from './features.js'
import { DEFAULT_CLI_OPTIONS, cliOptionsPatchSchema, cliOptionsSchema, type CliOptions } from './cli-settings.js'
import { WELCOME_PROFILES, type WelcomeProfile } from './welcome-cards.js'
import {
  acpConfigOf,
  agentConfigSchema,
  agentRecord,
  claudeConfigSchema,
  codexConfigSchema,
  opencodeConfigSchema,
  grokConfigSchema,
  antigravityConfigSchema,
  copilotConfigSchema,
  defaultConfigFor,
  DEFAULT_CLAUDE_CONFIG,
  DEFAULT_CODEX_CONFIG,
  DEFAULT_OPENCODE_CONFIG,
  DEFAULT_GROK_CONFIG,
  DEFAULT_ANTIGRAVITY_CONFIG,
  DEFAULT_COPILOT_CONFIG,
  type AcpAgentConfig,
  type AgentConfig,
  type ClaudeConfig,
  type CodexConfig,
  type OpencodeConfig,
  type GrokConfig,
  type AntigravityConfig,
  type CopilotConfig,
} from './agent-config.js'

/**
 * Account-specific settings, as opposed to instance settings.
 *
 * They describe a starting point, not server behavior: how conversations open when nothing else
 * is specified. Two people in one project may thus use different safeguards, intentionally:
 * permission mode concerns whoever reads the answers, not the instance.
 */
/**
 * Card order within a column: `manual` follows drag and drop, `recent` puts the latest arrival
 * first, `oldest` puts the earliest first (a queue).
 */
export const boardOrderSchema = z.enum(['manual', 'recent', 'oldest'])
export type BoardOrder = z.infer<typeof boardOrderSchema>

export interface UserSettingsDto {
  news: NewsPreferences
  agentDefaults: AgentDefaults
  /**
   * Collapsed sidebar projects.
   *
   * Track collapsed rather than expanded projects so new projects open expanded without needing
   * to be added to a list.
   *
   * Stored per account rather than browser, unlike width or a project's home screen: collapsing
   * a project means it is not currently being worked on, still true after switching machines or
   * opening the phone app.
   */
  collapsedProjects: string[]
  /**
   * Topics folded in the session list, like collapsed projects: per account, since topics are
   * shared and one member folding "On call" must not fold it for the others.
   */
  collapsedTopics: string[]
  /**
   * CLIs to hide while uninstalled.
   *
   * Someone using only Claude Code need not see three “Install” buttons for every new session.
   * Hiding is not disabling: a hidden CLI reappears if installed, and one click reopens the
   * list. Account-level, like collapsed projects, so the choice applies across devices. The
   * built-in CLIs only: an administrator turns an added agent off for everyone.
   */
  hiddenAgents: BuiltinAgent[]
  /**
   * Options set once per CLI and applied to each of this account's sessions at launch (Settings ›
   * <CLI> › General). Account-level like the defaults: one person dropping Claude's signature from
   * commits does not drop it from a colleague's.
   */
  cliOptions: CliOptions
  /**
   * CLIs whose composer already offered to keep a session's settings as defaults, accepted or
   * declined. Asked once per CLI and account: the offer exists for the first session, when a user
   * tunes permissions and model and would otherwise redo it in the next one. Later changes go
   * through the composer's settings panel, which saves defaults at any time.
   */
  agentDefaultsOffered: AgentKind[]
  /**
   * Per-project board-column ordering: manual (drag and drop), latest arrival first or earliest
   * arrival first. Absent defaults to manual. Account-level rather than project-level: it is a
   * way to read the board, not a rule one member imposes on others.
   */
  boardOrder: Record<string, BoardOrder>
  /**
   * Lanes a person folded on each board, on larger screens. Absent, the board opens as it first does:
   * the abandoned lane folded, the others open.
   */
  boardFolds: Record<string, CardColumn[]>
  /**
   * Suggested parent directory for project creation; `null` until a project has been created
   * this way.
   *
   * Remembered on every creation rather than configured separately: people store projects in
   * the same place, and the first creation establishes it.
   */
  projectsDir: string | null
  /**
   * Theme and appearance settings; `null` until this account saves any.
   *
   * Account-level for the same reason as collapsed projects: colors follow device changes. The
   * browser keeps a copy read before hydration to prevent flashing, but this value is
   * authoritative.
   *
   * `null` rather than defaults allows first load to upload existing browser settings instead
   * of overwriting them.
   */
  appearance: AppearancePrefs | null
  /** Kinds that reach this account's subscribed devices as system notifications, on every device. */
  notifications: NotificationPrefs
  /**
   * Kinds that show a toast in the open app. `null` follows `notifications`: one switch drove both
   * before they were split, and an account that turned a kind off meant both. See `toastPrefs`.
   */
  toasts: NotificationPrefs | null
  /** Whether and how sessions this account stopped on a usage limit resume by themselves. */
  usageLimitResume: UsageLimitResumePrefs
  /**
   * Settings pinned below the composer per CLI, in addition to the permanent model/effort chip.
   * Desktop screens only; phones retain only the chip.
   *
   * Category keys (`ultracode`, `permission`, etc.) in display order, not values: pinning
   * exposes a control while the setting remains in the conversation. Per CLI because categories
   * do not map across CLIs, like defaults. Account-level so the bar follows device changes,
   * like collapsed projects.
   */
  composerLayout: ComposerLayout
  /**
   * First-open tour and its progress.
   *
   * Account-level rather than browser-level: onboarding configures the account (agents,
   * appearance, instructions), so resuming on another device must continue at the right step.
   */
  onboarding: OnboardingState
  /** What this account was last shown after an update. */
  whatsNew: WhatsNewState
  /**
   * Saved views of the session wall, in tab order; `null` until the account changes any, so the
   * built-in views can still evolve for accounts that never touched them.
   *
   * Account-level like collapsed projects: a view is a way of watching one's own work, wanted
   * on every device.
   */
  sessionViews: SessionView[] | null
  /**
   * Defaults for new projects created by this account when creation specifies nothing.
   *
   * Account-level, not instance-wide: instruction and memory storage are personal working
   * preferences, like permission mode.
   */
  projectDefaults: ProjectDefaults
  /**
   * YouTube link of the radio in the rail; `null` plays Claude FM.
   *
   * Account-level: what one listens to while working follows them to every device.
   */
  radioUrl: string | null
  /**
   * Language of the account's Sillage interface, as the web last applied it; `null` until a
   * browser reports it. The interface itself picks its language per browser: this copy lets
   * agent-facing tools answer with the labels the person sees (the user guide's `search_guide`
   * and `read_guide` default to it).
   */
  interfaceLanguage: InterfaceLanguage | null
  /**
   * Status line under the composer: every item in display order, switched on or off; `null`
   * until the account changes it, so the default line can still evolve for accounts that never
   * touched it.
   *
   * One list for every CLI rather than one per CLI like the composer layout: most items (tokens,
   * context, worktree) mean the same everywhere, and an item a CLI does not report simply hides
   * in its sessions. Account-level so the line follows device changes.
   */
  statusBar: StatusBarItem[] | null
  /**
   * Indicator band above the Activity wall: same items and same rules as `statusBar`, from its own
   * catalog (subscription quotas, today's consumption, machine resources). `null` until changed.
   */
  wallIndicators: StatusBarItem[] | null
  /**
   * What each card of the Activity wall says of its session under the thread (model, cost, account…):
   * same rules as `statusBar`, from its own catalog. `null` until changed.
   */
  wallCards: StatusBarItem[] | null
  /**
   * The rail's movable entries in display order, stored like `statusBar`: `on` keeps an entry in
   * the rail, off puts it in the rail's « More » menu. `null` until changed. Account-level: what one
   * wants within reach follows them to every device.
   */
  railEntries: StatusBarItem[] | null
  /** The conversation toolbar's buttons, under the same rules as `railEntries`. */
  conversationToolbar: StatusBarItem[] | null
  /**
   * Where text typed in a browser's address bar is searched, and new profiles' default home page.
   * Account-level: which search engine one uses is a personal habit, like the radio.
   */
  searchEngine: SearchEngine
  /** The language spoken to Sillage, the voice answering in voice mode, when silence ends a turn. */
  voice: VoicePrefs
  /**
   * IANA zone dates are shown in; `null` follows each device. Fixed by someone whose computers
   * disagree, or who travels and keeps thinking in their own time.
   */
  timeZone: string | null
  /** 12-hour or 24-hour clock; `null` follows the interface's language. */
  clock: Clock | null
  /**
   * Features this account switched on or off itself (`features.ts`); `null` until it sets any.
   * What it never set follows the preset of its welcome profile, everything on without one.
   * Account-level: what one wants to see follows them to every device.
   */
  features: FeatureSwitches | null
}

export const clockSchema = z.enum(['12h', '24h'])
export type Clock = z.infer<typeof clockSchema>

export const timeZoneSchema = z.string().max(64).refine(isTimeZone, 'Unknown time zone.')

/** How a proportion (quota, context) is drawn in the status line. */
export const statusBarFormatSchema = z.enum(['bar', 'ring', 'text'])
export type StatusBarFormat = z.infer<typeof statusBarFormatSchema>

/** Which quota windows the status line shows: the most used one, or all the CLI reports. */
export const statusBarWindowsSchema = z.enum(['busiest', 'all'])
export type StatusBarWindows = z.infer<typeof statusBarWindowsSchema>

/**
 * One status line item. `key` stays a free string: the catalog lives in the UI, and a key a later
 * version drops must not invalidate the rest of the list; readers skip keys they do not know.
 */
export const statusBarItemSchema = z.object({
  key: z.string().min(1).max(40),
  on: z.boolean(),
  format: statusBarFormatSchema.optional(),
  windows: statusBarWindowsSchema.optional(),
})
export type StatusBarItem = z.infer<typeof statusBarItemSchema>

const MAX_STATUS_BAR_ITEMS = 32

/**
 * `auto` instructions: use the repository if it already has `AGENTS.md` or `CLAUDE.md`,
 * otherwise Sillage, matching the server's previous automatic behavior.
 */
export interface ProjectDefaults {
  instructionsMode: 'auto' | 'sillage' | 'repo'
  memoryMode: MemoryMode
}

export const DEFAULT_PROJECT_DEFAULTS: ProjectDefaults = { instructionsMode: 'auto', memoryMode: 'sillage' }

export const projectDefaultsSchema = z.object({
  instructionsMode: z.union([z.literal('auto'), instructionsModeSchema]).default('auto').catch('auto'),
  memoryMode: memoryModeSchema.default('sillage').catch('sillage'),
})

/**
 * What the tour records for itself. Everything else it sets is written where it lives (agent
 * defaults, appearance, project defaults, instructions) and read back from there for the recap.
 *
 * The first tour opened with a questionnaire (agents used, solo or team, devices, guidance level).
 * Each answer could be read from the machine or asked where it mattered, so the tour no longer
 * asks; stored answers from that version are dropped on parse.
 */
export interface OnboardingAnswers {
  /** The quick permission policy last picked, shown selected when the tour is replayed. */
  permission: 'manual' | 'auto' | 'acceptEdits' | 'bypass'
  /**
   * The welcome conversation's first answer, `null` until given: it presets the features the
   * person has not switched themselves (`features.ts`).
   */
  profile: WelcomeProfile | null
  /**
   * The CLI the first run's welcome conversation starts with, picked on the agents step when
   * several are installed; `null` leaves it to the order Sillage proposes. A built-in one: that
   * conversation promises an agent that cannot write.
   */
  welcomeAgent: BuiltinAgent | null
}

export interface OnboardingState {
  /**
   * True while onboarding is due. Defaults to false so older accounts do not unexpectedly see
   * it on their next login; account creation and “Replay tour” in settings enable it.
   */
  pending: boolean
  /** Current step index in the list the UI derives from the edition and the account's role. */
  step: number
  answers: OnboardingAnswers
  /** IDs of steps skipped with “Later”, for the recap. */
  skipped: string[]
  /**
   * IDs of visited steps, continued or skipped: users can revisit them from the list in either
   * direction without repeating intermediate steps.
   */
  visited: string[]
}

export const DEFAULT_ONBOARDING_ANSWERS: OnboardingAnswers = {
  permission: 'auto',
  profile: null,
  welcomeAgent: null,
}

export const DEFAULT_ONBOARDING: OnboardingState = {
  pending: false,
  step: 0,
  answers: DEFAULT_ONBOARDING_ANSWERS,
  skipped: [],
  visited: [],
}

export const onboardingAnswersSchema = z.object({
  permission: z.enum(['manual', 'auto', 'acceptEdits', 'bypass']).default('auto').catch('auto'),
  profile: z.enum(WELCOME_PROFILES).nullable().default(null).catch(null),
  welcomeAgent: builtinAgentSchema.nullable().default(null).catch(null),
})

export const onboardingStateSchema = z.object({
  pending: z.boolean().default(false).catch(false),
  step: z.number().int().min(0).max(32).default(0).catch(0),
  answers: onboardingAnswersSchema.default(DEFAULT_ONBOARDING_ANSWERS).catch(DEFAULT_ONBOARDING_ANSWERS),
  skipped: z.array(z.string().max(40)).max(32).default([]).catch([]),
  visited: z.array(z.string().max(40)).max(32).default([]).catch([]),
})

/**
 * The window (or, for a patch release, the toast) shown the first time an account opens Sillage
 * after an update. Account-level like the tour: seen once, whatever the device.
 */
export interface WhatsNewState {
  /**
   * Last release (`X.Y.Z`) whose news this account was shown. `null` until a version with the
   * window first runs: such an account sees the installed release only, and a new account, whose
   * tour is due, starts at the installed release without seeing it.
   */
  lastSeenVersion: string | null
  /** Off: updates pass silently, the notes staying in Settings › Release notes. */
  showAfterUpdate: boolean
}

export const DEFAULT_WHATS_NEW: WhatsNewState = {
  lastSeenVersion: null,
  showAfterUpdate: true,
}

export const whatsNewStateSchema = z.object({
  lastSeenVersion: z.string().regex(/^\d+\.\d+\.\d+$/).nullable().default(null).catch(null),
  showAfterUpdate: z.boolean().default(true).catch(true),
})

/**
 * Pinned category keys per agent; none for an added agent without an entry. Unknown keys are
 * ignored on display, as are `model` and `effort` saved by earlier versions.
 */
export interface ComposerLayout {
  claude: string[]
  codex: string[]
  opencode: string[]
  grok: string[]
  antigravity: string[]
  copilot: string[]
  [agent: AcpAgentKey]: string[]
}

/** Nothing pinned: only the model/effort chip. */
export const DEFAULT_COMPOSER_LAYOUT: ComposerLayout = {
  claude: [],
  codex: [],
  opencode: [],
  grok: [],
  antigravity: [],
  copilot: [],
}

/** A category key as named by `agent-settings`, with no longer values allowed. */
const pinnedKeysSchema = z.array(z.string().min(1).max(40)).max(16)

export const composerLayoutSchema = agentRecord({
  claude: pinnedKeysSchema.default(DEFAULT_COMPOSER_LAYOUT.claude).catch(DEFAULT_COMPOSER_LAYOUT.claude),
  codex: pinnedKeysSchema.default(DEFAULT_COMPOSER_LAYOUT.codex).catch(DEFAULT_COMPOSER_LAYOUT.codex),
  opencode: pinnedKeysSchema.default(DEFAULT_COMPOSER_LAYOUT.opencode).catch(DEFAULT_COMPOSER_LAYOUT.opencode),
  grok: pinnedKeysSchema.default(DEFAULT_COMPOSER_LAYOUT.grok).catch(DEFAULT_COMPOSER_LAYOUT.grok),
  antigravity: pinnedKeysSchema.default(DEFAULT_COMPOSER_LAYOUT.antigravity).catch(DEFAULT_COMPOSER_LAYOUT.antigravity),
  copilot: pinnedKeysSchema.default(DEFAULT_COMPOSER_LAYOUT.copilot).catch(DEFAULT_COMPOSER_LAYOUT.copilot),
}, () => pinnedKeysSchema)

/**
 * The server knows neither themes nor sliders: it stores UI-provided data within size limits.
 * Removed theme names fall back to the client default.
 */
export interface AppearancePrefs {
  theme: string | null
  syntax: string | null
  /** Absent on older accounts: the UI uses the Sillage logo. */
  typingIndicator?: string | null
  toolStyle?: string | null
  /** How threads show reasoning; absent on accounts that never chose, which get it folded. */
  thinkingDisplay?: string | null
  /** What each session row says in the navigation; absent on accounts that never chose, which get the standard row. */
  sessionRows?: string | null
  /** Font IDs from the UI catalog; absent on older accounts, which keep the system fonts. */
  fonts?: { sans: string | null; mono: string | null } | null
  /** Slider values keyed by setting name (`hue`, `tint`, `readingSize`, etc.). */
  values: Record<string, number>
}

/**
 * Complete defaults per agent, never shared defaults. An added agent has an entry once someone
 * saved some (`agentDefaultOf`).
 *
 * Same reason as `AgentConfig`: Claude permission modes and Codex approval/sandbox pairs do not
 * map onto each other; a single setting would invent that mapping.
 */
export interface AgentDefaults {
  claude: ClaudeConfig
  codex: CodexConfig
  opencode: OpencodeConfig
  grok: GrokConfig
  antigravity: AntigravityConfig
  copilot: CopilotConfig
  [agent: AcpAgentKey]: AcpAgentConfig
}

export const DEFAULT_AGENT_DEFAULTS: AgentDefaults = {
  claude: DEFAULT_CLAUDE_CONFIG,
  codex: DEFAULT_CODEX_CONFIG,
  opencode: DEFAULT_OPENCODE_CONFIG,
  grok: DEFAULT_GROK_CONFIG,
  antigravity: DEFAULT_ANTIGRAVITY_CONFIG,
  copilot: DEFAULT_COPILOT_CONFIG,
}

/** What an agent's new conversations start with: the account's choice, else what the agent decides. */
export function agentDefaultOf(defaults: AgentDefaults, agent: AgentKind): AgentConfig {
  return defaults[agent] ?? defaultConfigFor(agent)
}

/**
 * Reads stored account settings.
 *
 * Tolerant at every level: newly added settings, protocol values since removed or half-written
 * records fall back to CLI defaults instead of making settings unreadable. These are
 * conversation starting points; none warrants an error.
 */
export const agentDefaultsSchema = agentRecord({
  claude: claudeConfigSchema.catch(DEFAULT_CLAUDE_CONFIG),
  codex: codexConfigSchema.catch(DEFAULT_CODEX_CONFIG),
  // `default` as well as `catch`: settings predating opencode lack the key.
  opencode: opencodeConfigSchema.default(DEFAULT_OPENCODE_CONFIG).catch(DEFAULT_OPENCODE_CONFIG),
  grok: grokConfigSchema.default(DEFAULT_GROK_CONFIG).catch(DEFAULT_GROK_CONFIG),
  antigravity: antigravityConfigSchema.default(DEFAULT_ANTIGRAVITY_CONFIG).catch(DEFAULT_ANTIGRAVITY_CONFIG),
  copilot: copilotConfigSchema.default(DEFAULT_COPILOT_CONFIG).catch(DEFAULT_COPILOT_CONFIG),
}, acpConfigOf)

export const appearancePrefsSchema = z.object({
  theme: z.string().max(40).nullable(),
  syntax: z.string().max(40).nullable(),
  typingIndicator: z.string().max(40).nullable().optional(),
  toolStyle: z.string().max(40).nullable().optional(),
  thinkingDisplay: z.string().max(40).nullable().optional(),
  sessionRows: z.string().max(40).nullable().optional(),
  fonts: z
    .object({ sans: z.string().max(40).nullable(), mono: z.string().max(40).nullable() })
    .nullable()
    .optional(),
  values: z
    .record(z.string().max(40), z.number().finite())
    .refine((values) => Object.keys(values).length <= 32),
})

const radioUrlSchema = z.string().trim().max(MAX_RADIO_URL_CHARS)
  .refine((link) => youtubeVideoId(link) !== null, 'Use a YouTube video or live link')

/** The interface's languages, as the web's catalogs name them. */
export const interfaceLanguageSchema = z.enum(['en', 'fr'])
export type InterfaceLanguage = z.infer<typeof interfaceLanguageSchema>

/**
 * The agents this version can name. One that only a newer version knows is dropped alone: a list
 * read all or nothing would come back empty, and the next setting saved would store it so.
 */
const storedAgentsSchema = z.array(z.unknown())
  .transform((agents) => agents.filter((agent): agent is AgentKind => agentKindSchema.safeParse(agent).success))

export const storedUserSettingsSchema = z
  .object({
    news: newsPreferencesSchema.default(DEFAULT_NEWS_PREFERENCES).catch(DEFAULT_NEWS_PREFERENCES),
    agentDefaults: agentDefaultsSchema.catch(DEFAULT_AGENT_DEFAULTS),
    // Never purged of deleted projects: unknown IDs cost readers nothing,
    // while cleanup would require touching these settings on every deletion,
    // including for accounts that no longer sign in.
    collapsedProjects: z.array(z.string()).default([]).catch([]),
    collapsedTopics: z.array(z.string()).default([]).catch([]),
    hiddenAgents: z.array(builtinAgentSchema).default([]).catch([]),
    cliOptions: cliOptionsSchema.default(DEFAULT_CLI_OPTIONS).catch(DEFAULT_CLI_OPTIONS),
    agentDefaultsOffered: storedAgentsSchema.default([]).catch([]),
    boardOrder: z.record(z.string(), boardOrderSchema).default({}).catch({}),
    boardFolds: z.record(z.string(), z.array(cardColumnSchema)).default({}).catch({}),
    projectsDir: z.string().nullable().default(null).catch(null),
    appearance: appearancePrefsSchema.nullable().default(null).catch(null),
    notifications: notificationPrefsSchema.default(DEFAULT_NOTIFICATION_PREFS).catch(DEFAULT_NOTIFICATION_PREFS),
    toasts: notificationPrefsSchema.nullable().default(null).catch(null),
    usageLimitResume: usageLimitResumePrefsSchema.default(DEFAULT_USAGE_LIMIT_RESUME).catch(DEFAULT_USAGE_LIMIT_RESUME),
    composerLayout: composerLayoutSchema.default(DEFAULT_COMPOSER_LAYOUT).catch(DEFAULT_COMPOSER_LAYOUT),
    onboarding: onboardingStateSchema.default(DEFAULT_ONBOARDING).catch(DEFAULT_ONBOARDING),
    whatsNew: whatsNewStateSchema.default(DEFAULT_WHATS_NEW).catch(DEFAULT_WHATS_NEW),
    projectDefaults: projectDefaultsSchema.default(DEFAULT_PROJECT_DEFAULTS).catch(DEFAULT_PROJECT_DEFAULTS),
    sessionViews: z.array(sessionViewSchema).max(MAX_SESSION_VIEWS).nullable().default(null).catch(null),
    radioUrl: radioUrlSchema.nullable().default(null).catch(null),
    interfaceLanguage: interfaceLanguageSchema.nullable().default(null).catch(null),
    statusBar: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().default(null).catch(null),
    wallIndicators: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().default(null).catch(null),
    wallCards: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().default(null).catch(null),
    railEntries: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().default(null).catch(null),
    conversationToolbar: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().default(null).catch(null),
    searchEngine: searchEngineSchema.default(DEFAULT_SEARCH_ENGINE).catch(DEFAULT_SEARCH_ENGINE),
    voice: voicePrefsSchema.default(DEFAULT_VOICE_PREFS).catch(DEFAULT_VOICE_PREFS),
    timeZone: timeZoneSchema.nullable().default(null).catch(null),
    clock: clockSchema.nullable().default(null).catch(null),
    features: storedFeatureSwitchesSchema.nullable().default(null).catch(null),
  })
  .catch({
    news: DEFAULT_NEWS_PREFERENCES,
    agentDefaults: DEFAULT_AGENT_DEFAULTS,
    collapsedProjects: [],
    collapsedTopics: [],
    hiddenAgents: [],
    cliOptions: DEFAULT_CLI_OPTIONS,
    agentDefaultsOffered: [],
    boardOrder: {},
    boardFolds: {},
    projectsDir: null,
    appearance: null,
    notifications: DEFAULT_NOTIFICATION_PREFS,
    toasts: null,
    usageLimitResume: DEFAULT_USAGE_LIMIT_RESUME,
    composerLayout: DEFAULT_COMPOSER_LAYOUT,
    onboarding: DEFAULT_ONBOARDING,
    whatsNew: DEFAULT_WHATS_NEW,
    projectDefaults: DEFAULT_PROJECT_DEFAULTS,
    sessionViews: null,
    radioUrl: null,
    interfaceLanguage: null,
    statusBar: null,
    wallIndicators: null,
    wallCards: null,
    railEntries: null,
    conversationToolbar: null,
    searchEngine: DEFAULT_SEARCH_ENGINE,
    voice: DEFAULT_VOICE_PREFS,
    timeZone: null,
    clock: null,
    features: null,
  })

export const updateUserSettingsBodySchema = z.object({
  /**
   * Defaults for one CLI, identified by the configuration discriminant. Other CLIs retain their
   * values: the screen edits one at a time, and sending both could overwrite changes made by
   * another tab.
   */
  agentDefault: agentConfigSchema.optional(),
  /** Whole list: display state, not an opening-history log. */
  collapsedProjects: z.array(z.string().uuid()).optional(),
  /** Whole list, for the same reason. */
  collapsedTopics: z.array(z.string().uuid()).optional(),
  /** Whole list, for the same reason. */
  hiddenAgents: z.array(builtinAgentSchema).optional(),
  /** Merged per option: the General tab sends the one switch it flipped. */
  cliOptions: cliOptionsPatchSchema.optional(),
  /** Whole list, like hidden CLIs. */
  agentDefaultsOffered: z.array(agentKindSchema).optional(),
  /** Order for one board; other projects keep theirs. */
  boardOrder: z.object({ projectId: z.string().uuid(), order: boardOrderSchema }).optional(),
  /** Whole list of one board's folded lanes; other projects keep theirs. */
  boardFolds: z.object({ projectId: z.string().uuid(), folded: z.array(cardColumnSchema).max(CARD_COLUMNS.length) }).optional(),
  /** `null` clears the remembered directory; absent leaves it unchanged. */
  projectsDir: z.string().min(1).nullable().optional(),
  /** Replaced wholesale, like collapsed projects. */
  appearance: appearancePrefsSchema.optional(),
  notifications: notificationPrefsSchema.optional(),
  /** Replaced wholesale, like `notifications`: the toasts' own switches. */
  toasts: notificationPrefsSchema.optional(),
  /** Replaced wholesale: three fields edited on one form. */
  usageLimitResume: usageLimitResumePrefsSchema.optional(),
  /** Also replaced wholesale: the UI knows the CLI's entire list. */
  composerLayout: composerLayoutSchema.optional(),
  /** Replaced wholesale: onboarding knows its complete state at every step. */
  onboarding: onboardingStateSchema.optional(),
  /** Replaced wholesale: the window records the version and the settings page the switch. */
  whatsNew: whatsNewStateSchema.optional(),
  /** Replaced wholesale: two choices always made together. */
  projectDefaults: projectDefaultsSchema.optional(),
  /** Whole list in tab order, like collapsed projects: the wall knows every view it shows. */
  sessionViews: z.array(sessionViewSchema).max(MAX_SESSION_VIEWS)
    .refine((views) => new Set(views.map((view) => view.id)).size === views.length, 'Duplicate view id')
    .optional(),
  /** `null` goes back to Claude FM; absent leaves the station unchanged. */
  radioUrl: radioUrlSchema.nullable().optional(),
  /** The language the interface applied in the browser sending it. */
  interfaceLanguage: interfaceLanguageSchema.optional(),
  /** Whole list in display order; `null` goes back to the default line. */
  statusBar: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().optional(),
  /** Whole band in display order; `null` goes back to the default band. */
  wallIndicators: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().optional(),
  /** Whole list of what the wall's cards show; `null` returns to the default. */
  wallCards: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().optional(),
  /** Whole list in display order; `null` goes back to the default rail. */
  railEntries: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().optional(),
  /** Whole list in display order; `null` goes back to the default toolbar. */
  conversationToolbar: z.array(statusBarItemSchema).max(MAX_STATUS_BAR_ITEMS).nullable().optional(),
  searchEngine: searchEngineSchema.optional(),
  /** Replaced wholesale: one small panel edits them all. */
  voice: voicePrefsSchema.optional(),
  /** `null` follows each device again. */
  timeZone: timeZoneSchema.nullable().optional(),
  /** `null` follows the interface's language again. */
  clock: clockSchema.nullable().optional(),
  /**
   * Merged into the account's switches: the welcome card sends all it set, Settings one at a time.
   * `news` and `usageResume` go to their own settings' switch.
   */
  features: z.record(featureIdSchema, z.boolean()).optional(),
})

/** The kinds that show a toast in the open app: their own switches once set, else the devices' ones. */
export function toastPrefs(settings: Pick<UserSettingsDto, 'notifications' | 'toasts'>): NotificationPrefs {
  return settings.toasts ?? settings.notifications
}


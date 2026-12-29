import { resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { userSettings, type Db } from '@sillage/db'
import {
  DEFAULT_ONBOARDING,
  DEFAULT_WHATS_NEW,
  releaseVersion,
  storedUserSettingsSchema,
  withFeatureSwitches,
  type AgentConfig,
  type AgentKind,
  type AppearancePrefs,
  type FeatureSwitches,
  type InterfaceLanguage,
  type SearchEngine,
  type BoardOrder,
  type CardColumn,
  type BuiltinAgent,
  type CliOptionsPatch,
  type ComposerLayout,
  type NotificationPrefs,
  type OnboardingState,
  type ProjectDefaults,
  type UserSettingsDto,
  type NewsPreferences,
  type SessionView,
  type StatusBarItem,
  type UsageLimitResumePrefs,
  type VoicePrefs,
  type WhatsNewState,
} from '@sillage/protocol'
import { looksLikeProject } from '../projects/folder-path.js'
import { CURRENT_VERSION } from '../update/version.js'

export type UserSettings = UserSettingsDto

/** Account settings including protocol defaults. One JSON row per account: settings need neither filtering nor joins, and individual columns would require migrations for every new checkbox. Reread on every call like instance settings; used when opening screens or creating conversations, never on hot paths. */
export function readUserSettings(db: Db, userId: string): UserSettings {
  const row = db.select().from(userSettings).where(eq(userSettings.userId, userId)).get()
  return storedUserSettingsSchema.parse(parseData(row?.data))
}

/** Replaces one CLI's defaults without affecting the other. Reread before rewriting: JSON will contain other settings, and inserts based solely on request bodies would erase them. */
export function writeUserAgentDefault(db: Db, userId: string, config: AgentConfig): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({
    ...current,
    agentDefaults: {
      ...current.agentDefaults,
      // Additional directories belong to specific projects:
      // fixing them in account defaults would carry them into
      // unrelated conversations.
      [config.agent]: { ...config, additionalDirectories: [] },
    },
  })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the whole set of collapsed sidebar projects. Send the entire client-known display state rather than an ID to toggle: server-side toggling would make results depend on arrival order from tabs sharing the sidebar. */
export function writeCollapsedProjects(db: Db, userId: string, projectIds: string[]): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, collapsedProjects: [...new Set(projectIds)] })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the whole set of folded topics, for the same reason as collapsed projects. */
export function writeCollapsedTopics(db: Db, userId: string, topicIds: string[]): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, collapsedTopics: [...new Set(topicIds)] })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Project board order without affecting other projects. */
export function writeBoardOrder(db: Db, userId: string, projectId: string, order: BoardOrder): void {
  const current = readUserSettings(db, userId)
  const boardOrder = { ...current.boardOrder }
  // Manual order is the default; storing it would only enlarge the payload.
  if (order === 'manual') delete boardOrder[projectId]
  else boardOrder[projectId] = order
  const data = JSON.stringify({ ...current, boardOrder })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** The lanes folded on one board, others untouched. Kept even as the board first opens: unfolding everything is a choice. */
export function writeBoardFolds(db: Db, userId: string, projectId: string, folded: CardColumn[]): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, boardFolds: { ...current.boardFolds, [projectId]: [...new Set(folded)] } })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the set of CLIs hidden while missing, like collapsed projects. */
export function writeHiddenAgents(db: Db, userId: string, agents: BuiltinAgent[]): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, hiddenAgents: [...new Set(agents)] })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the set of CLIs whose composer already offered to save its settings as defaults. */
export function writeAgentDefaultsOffered(db: Db, userId: string, agents: AgentKind[]): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, agentDefaultsOffered: [...new Set(agents)] })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the whole first-run state. Also called during account creation to make the first run due: this is the only way to schedule it, so accounts predating it never see it. */
export function writeOnboarding(db: Db, userId: string, onboarding: OnboardingState): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, onboarding })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the post-update window's state: the last version shown and whether to show it at all. */
export function writeWhatsNew(db: Db, userId: string, whatsNew: WhatsNewState): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, whatsNew })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces all defaults for future projects. */
export function writeProjectDefaults(db: Db, userId: string, projectDefaults: ProjectDefaults): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, projectDefaults })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the resume-after-limit preferences wholesale: one form edits the three fields together. */
export function writeUsageLimitResume(db: Db, userId: string, usageLimitResume: UsageLimitResumePrefs): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, usageLimitResume })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the whole list of saved wall views, in tab order. */
export function writeSessionViews(db: Db, userId: string, sessionViews: SessionView[]): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, sessionViews })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/**
 * Initial due first-run state at its first step, assigned to new accounts. They also start at the
 * installed release: the window shown after an update tells what changed since one used Sillage,
 * and must not cover the welcome conversation that ends the first run.
 */
export function armOnboarding(db: Db, userId: string): void {
  writeOnboarding(db, userId, { ...DEFAULT_ONBOARDING, pending: true })
  writeWhatsNew(db, userId, { ...DEFAULT_WHATS_NEW, lastSeenVersion: releaseVersion(CURRENT_VERSION) })
}

/**
 * Remembers the parent of a project just created there, unless that parent is itself a project:
 * suggesting it again would nest every following project inside it.
 */
export function rememberProjectsDir(db: Db, userId: string, parentDir: string): void {
  const path = resolve(parentDir)
  if (!looksLikeProject(path)) writeProjectsDir(db, userId, path)
}

/** Parent directory suggested for the next project, or `null` to forget it. */
export function writeProjectsDir(db: Db, userId: string, projectsDir: string | null): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, projectsDir })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces theme and sliders together: the interface always sends complete state. */
export function writeAppearance(db: Db, userId: string, appearance: AppearancePrefs): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, appearance })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces notification preferences together, like appearance. */
export function writeNotificationPrefs(db: Db, userId: string, notifications: NotificationPrefs): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, notifications })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces the toasts' switches together, apart from the devices' ones. */
export function writeToastPrefs(db: Db, userId: string, toasts: NotificationPrefs): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, toasts })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/**
 * Merges a change to some CLI options into the stored ones, option by option: two tabs flipping
 * different switches must both stick, which a wholesale write would not allow.
 */
export function writeCliOptions(db: Db, userId: string, patch: CliOptionsPatch): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({
    ...current,
    cliOptions: { ...current.cliOptions, claude: { ...current.cliOptions.claude, ...patch.claude } },
  })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

/** Replaces settings pinned below the composer, per CLI. */
export function writeComposerLayout(db: Db, userId: string, composerLayout: ComposerLayout): void {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify({ ...current, composerLayout })

  db.insert(userSettings)
    .values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } })
    .run()
}

function parseData(data: string | undefined): unknown {
  if (!data) return {}

  try {
    return JSON.parse(data)
  } catch {
    // Treat unreadable payloads as absent: defaults take over and the next
    // interface write replaces them.
    return {}
  }
}

export function writeNewsPreferences(db: Db, userId: string, news: NewsPreferences): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), news })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/** Whole status line in display order; `null` returns to the default line. */
export function writeStatusBar(db: Db, userId: string, statusBar: StatusBarItem[] | null): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), statusBar })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/** Whole indicator band of the Activity wall in display order; `null` returns to the default. */
export function writeWallIndicators(db: Db, userId: string, wallIndicators: StatusBarItem[] | null): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), wallIndicators })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/** The rail's, the conversation toolbar's or the wall cards' layout in display order; `null` returns to the default. */
export function writeToolbarLayout(db: Db, userId: string, field: 'railEntries' | 'conversationToolbar' | 'wallCards', items: StatusBarItem[] | null): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), [field]: items })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/** The interface language a browser applied, kept for agent tools that answer in it. */
export function writeInterfaceLanguage(db: Db, userId: string, interfaceLanguage: InterfaceLanguage): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), interfaceLanguage })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/** Where the account's address bars search, and its new profiles' default home page. */
export function writeSearchEngine(db: Db, userId: string, searchEngine: SearchEngine): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), searchEngine })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/** How the account talks to Sillage, replaced wholesale. */
export function writeVoicePrefs(db: Db, userId: string, voice: VoicePrefs): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), voice })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/** How dates are written: the zone (`null` follows each device) and the clock (`null` follows the language). */
export function writeDateFormat(db: Db, userId: string, format: Partial<Pick<UserSettingsDto, 'timeZone' | 'clock'>>): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), ...format })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/** `null` returns to Claude FM. */
export function writeRadioUrl(db: Db, userId: string, radioUrl: string | null): void {
  const data = JSON.stringify({ ...readUserSettings(db, userId), radioUrl })
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
}

/**
 * Merges switches into the account's (`features.ts`). `news` and `usageResume` had a setting of
 * their own first and keep it as their switch, so their pages and this one never disagree.
 * Returns whether the news was just switched on, which its feeds then fetch.
 */
export function writeFeatures(db: Db, userId: string, patch: FeatureSwitches): { newsOn: boolean } {
  const current = readUserSettings(db, userId)
  const data = JSON.stringify(withFeatureSwitches(current, patch))
  db.insert(userSettings).values({ userId, data })
    .onConflictDoUpdate({ target: userSettings.userId, set: { data } }).run()
  return { newsOn: patch.news === true && !current.news.enabled }
}

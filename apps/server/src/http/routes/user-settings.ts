import type { FastifyInstance } from 'fastify'
import { updateUserSettingsBodySchema, type UserSettingsDto } from '@sillage/protocol'
import {
  readUserSettings,
  writeAppearance,
  writeCollapsedProjects,
  writeCliOptions,
  writeCollapsedTopics,
  writeComposerLayout,
  writeDateFormat,
  writeFeatures,
  writeHiddenAgents,
  writeAgentDefaultsOffered,
  writeBoardFolds,
  writeBoardOrder,
  writeNotificationPrefs,
  writeToastPrefs,
  writeOnboarding,
  writeProjectDefaults,
  writeProjectsDir,
  writeSessionViews,
  writeInterfaceLanguage,
  writeRadioUrl,
  writeSearchEngine,
  writeStatusBar,
  writeUsageLimitResume,
  writeUserAgentDefault,
  writeVoicePrefs,
  writeWallIndicators,
  writeToolbarLayout,
  writeWhatsNew,
} from '../../settings/user-settings.js'
import { assertKnownAgents } from '../../acp-agents/known.js'
import type { AppContext } from '../context.js'
import { requireUser } from '../require-user.js'

/** Signed-in account settings. No reading or writing other accounts' settings, including by administrators: these are preferences rather than policy, and nobody should choose the model a colleague starts conversations with. */
/** Others that follow a setting: the linked browsers' extension takes the account's look. */
export interface UserSettingsHooks {
  appearanceChanged?: (userId: string) => void
  /** The news feature was switched on: its feeds fetch now rather than at the next hourly round. */
  newsEnabled?: () => void
  /** "Your browser" was switched off: agents let go of the tabs they hold in it. */
  userBrowserOff?: (userId: string) => void
  pullRequestWatchOff?: (userId: string) => void
}

export function registerUserSettingsRoutes(app: FastifyInstance, ctx: AppContext, hooks: UserSettingsHooks = {}): void {
  app.get('/api/me/settings', async (request): Promise<UserSettingsDto> => {
    const user = requireUser(request)
    return readUserSettings(ctx.db, user.id)
  })

  app.patch('/api/me/settings', async (request): Promise<UserSettingsDto> => {
    const user = requireUser(request)
    const body = updateUserSettingsBodySchema.parse(request.body)

    // Before the first write: a refusal leaves nothing of the body saved.
    const stored = readUserSettings(ctx.db, user.id)
    if (body.agentDefault) assertKnownAgents(ctx.db, [body.agentDefault.agent], Object.keys(stored.agentDefaults))
    if (body.agentDefaultsOffered) assertKnownAgents(ctx.db, body.agentDefaultsOffered, stored.agentDefaultsOffered)
    if (body.composerLayout) assertKnownAgents(ctx.db, Object.keys(body.composerLayout), Object.keys(stored.composerLayout))

    // All fields are optional: the defaults panel and sidebar write the same document
    // without addressing each other's settings.
    if (body.agentDefault) writeUserAgentDefault(ctx.db, user.id, body.agentDefault)
    if (body.collapsedProjects) writeCollapsedProjects(ctx.db, user.id, body.collapsedProjects)
    if (body.collapsedTopics) writeCollapsedTopics(ctx.db, user.id, body.collapsedTopics)
    if (body.hiddenAgents) writeHiddenAgents(ctx.db, user.id, body.hiddenAgents)
    if (body.cliOptions) writeCliOptions(ctx.db, user.id, body.cliOptions)
    if (body.agentDefaultsOffered) writeAgentDefaultsOffered(ctx.db, user.id, body.agentDefaultsOffered)
    if (body.boardOrder) writeBoardOrder(ctx.db, user.id, body.boardOrder.projectId, body.boardOrder.order)
    if (body.boardFolds) writeBoardFolds(ctx.db, user.id, body.boardFolds.projectId, body.boardFolds.folded)
    if (body.projectsDir !== undefined) writeProjectsDir(ctx.db, user.id, body.projectsDir)
    if (body.appearance) {
      writeAppearance(ctx.db, user.id, body.appearance)
      hooks.appearanceChanged?.(user.id)
    }
    if (body.notifications) writeNotificationPrefs(ctx.db, user.id, body.notifications)
    if (body.toasts) writeToastPrefs(ctx.db, user.id, body.toasts)
    if (body.usageLimitResume) writeUsageLimitResume(ctx.db, user.id, body.usageLimitResume)
    if (body.composerLayout) writeComposerLayout(ctx.db, user.id, body.composerLayout)
    if (body.onboarding) writeOnboarding(ctx.db, user.id, body.onboarding)
    if (body.whatsNew) writeWhatsNew(ctx.db, user.id, body.whatsNew)
    if (body.projectDefaults) writeProjectDefaults(ctx.db, user.id, body.projectDefaults)
    if (body.sessionViews) writeSessionViews(ctx.db, user.id, body.sessionViews)
    if (body.radioUrl !== undefined) writeRadioUrl(ctx.db, user.id, body.radioUrl)
    if (body.interfaceLanguage) writeInterfaceLanguage(ctx.db, user.id, body.interfaceLanguage)
    if (body.statusBar !== undefined) writeStatusBar(ctx.db, user.id, body.statusBar)
    if (body.wallIndicators !== undefined) writeWallIndicators(ctx.db, user.id, body.wallIndicators)
    if (body.wallCards !== undefined) writeToolbarLayout(ctx.db, user.id, 'wallCards', body.wallCards)
    if (body.railEntries !== undefined) writeToolbarLayout(ctx.db, user.id, 'railEntries', body.railEntries)
    if (body.conversationToolbar !== undefined) writeToolbarLayout(ctx.db, user.id, 'conversationToolbar', body.conversationToolbar)
    if (body.searchEngine) writeSearchEngine(ctx.db, user.id, body.searchEngine)
    if (body.voice) writeVoicePrefs(ctx.db, user.id, body.voice)
    if (body.timeZone !== undefined) writeDateFormat(ctx.db, user.id, { timeZone: body.timeZone })
    if (body.clock !== undefined) writeDateFormat(ctx.db, user.id, { clock: body.clock })
    if (body.features && writeFeatures(ctx.db, user.id, body.features).newsOn) hooks.newsEnabled?.()
    if (body.features?.pullRequestWatch === false) hooks.pullRequestWatchOff?.(user.id)
    if (body.features?.userBrowser === false) hooks.userBrowserOff?.(user.id)
    // Reread rather than rebuild from the body: the screen needs both CLIs, and
    // the body includes only one.
    return readUserSettings(ctx.db, user.id)
  })
}

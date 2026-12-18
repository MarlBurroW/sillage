import { compareCliVersions, PREFERRED_CLI_RELEASES, USER_BROWSER_AGENT_PREFIX, USER_BROWSER_CDP_PREFIX, USER_BROWSER_EXTENSION_PATH } from '@sillage/protocol'
import { registerDiscussionRoutes } from './routes/discussions.js'
import { registerNewsRoutes } from './routes/news.js'
import type { NewsService } from '../news/service.js'
import { registerRadioRoutes } from './routes/radio.js'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, sep } from 'node:path'
import compress from '@fastify/compress'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
import type { SessionRelay } from '../sessions/session-relay.js'
import type { AgentRegistry } from '../agents/registry.js'
import type { OpencodeAdapter } from '../agents/opencode/adapter.js'
import { CliInstaller } from '../agents/cli-install.js'
import type { AttachmentStore } from '../attachments/store.js'
import type { EventLog } from '../events/event-log.js'
import type { PushService } from '../push/push-service.js'
import type { SessionManager } from '../sessions/session-manager.js'
import type { TerminalManager } from '../terminals/terminal-manager.js'
import { registerListenHub } from '../ws/listen-hub.js'
import { registerTerminalHub } from '../ws/terminal-hub.js'
import { registerWebSocketHub } from '../ws/hub.js'
import { BENCHMARK_PREVIEW_PREFIX, MAX_ATTACHMENT_BYTES } from '@sillage/protocol'
import type { AppContext } from './context.js'
import { HttpError, registerErrorHandler, unauthorized } from './errors.js'
import { serializeRequest } from './redact.js'
import { registerIdentityHook } from './identity.js'
import { registerLocalOriginGuard } from './local-origin.js'
import { registerServerOriginGuard } from './server-origin.js'
import { registerSecurityHeaders } from './security-headers.js'
import { publicUrlOf } from '../settings/app-settings.js'
import { INSTANCE_PROFILE } from '../instance/profile.js'
import { RemoteAccessService } from '../remote-access/service.js'
import { SystemTailscaleCli } from '../remote-access/tailscale.js'
import { registerRemoteAccessRoutes } from './routes/remote-access.js'
import { registerApiTokenRoutes } from './routes/api-tokens.js'
import { registerV1Routes } from './v1/index.js'
import type { Scheduler } from '../scheduler/scheduler.js'
import type { TaskScheduler } from '../scheduler/task-scheduler.js'
import type { BenchmarkRunner } from '../benchmarks/runner.js'
import { registerBenchmarkRoutes } from './routes/benchmarks.js'
import { registerBenchmarkPresetRoutes } from './routes/benchmark-presets.js'
import { registerConsumptionRoutes } from './routes/consumption.js'
import { registerQuotaRoutes } from './routes/quotas.js'
import { QuotaBoard } from '../quotas/board.js'
import type { TurnUsageRecorder } from '../consumption/recorder.js'
import type { PriceCatalog } from '../pricing/catalog.js'
import { registerScheduleRoutes } from './routes/schedules.js'
import { registerActionRoutes } from './routes/actions.js'
import { HOOKS_PREFIX, registerAutomationRoutes } from './routes/automations.js'
import type { AutomationReceiver } from '../automations/receiver.js'
import type { ActionRunner } from '../actions/actions.js'
import type { WebhookService } from '../webhooks/service.js'
import { registerAgentRoutes } from './routes/agents.js'
import { registerMcpRoutes } from './routes/mcp.js'
import { MCP_PROXY_PREFIX, registerMcpOAuthRoutes } from '../mcp-oauth/routes.js'
import { MCP_OAUTH_CALLBACK_PATH, McpOAuthService } from '../mcp-oauth/service.js'
import { registerInstructionRoutes } from './routes/instructions.js'
import { registerMemoryRoutes } from './routes/memory.js'
import { registerSkillLibraryRoutes } from './routes/skill-library.js'
import { registerSkillSourceRoutes } from './routes/skill-sources.js'
import { registerSkillInstallRoutes } from './routes/skill-installs.js'
import { SkillSources } from '../skill-library/sources.js'
import { SkillLibrary } from '../skill-library/store.js'
import { registerSecretRoutes } from './routes/secrets.js'
import type { SecretStore } from '../secrets/store.js'
import { registerGitAccessRoutes, registerGitCredentialRoutes } from './routes/git-credentials.js'
import { registerWelcomeRoutes } from './routes/welcome.js'
import { registerFeatureProposalRoutes } from './routes/feature-proposals.js'
import { FeatureProposals } from '../features/proposals.js'
import { WelcomeConversations } from '../welcome/cards.js'
import { GitAccessRequests } from '../git-credentials/access-requests.js'
import { registerClaudeAccountRoutes } from './routes/claude-accounts.js'
import { registerClaudeSandboxRoutes } from './routes/claude-sandbox.js'
import { ClaudeSandboxSupport } from '../agents/claude/sandbox-support.js'
import { registerCodexAccountRoutes } from './routes/codex-accounts.js'
import { registerGrokAccountRoutes } from './routes/grok-accounts.js'
import { registerAntigravityAccountRoutes } from './routes/antigravity-accounts.js'
import { CloneJobs } from '../clone-jobs.js'
import { detach } from '../detach.js'
import { GitHubRepoCatalog } from '../git-credentials/github.js'
import type { GitCredentialStore } from '../git-credentials/store.js'
import type { ClaudeAccountStore } from '../claude-accounts/store.js'
import type { ClaudeLoginService } from '../claude-accounts/login.js'
import { ClaudeHostStatus } from '../claude-accounts/host-status.js'
import type { CodexAccountHomes } from '../codex-accounts/homes.js'
import type { CodexLoginService } from '../codex-accounts/login.js'
import type { CodexAccountStore } from '../codex-accounts/store.js'
import type { GrokAccountHomes } from '../grok-accounts/homes.js'
import type { AntigravityAccountHomes } from '../antigravity-accounts/homes.js'
import type { GrokLoginService } from '../grok-accounts/login.js'
import type { AntigravityLoginService } from '../antigravity-accounts/login.js'
import type { GrokAccountStore } from '../grok-accounts/store.js'
import type { CopilotAccountHomes } from '../copilot-accounts/homes.js'
import type { CopilotLoginService } from '../copilot-accounts/login.js'
import type { CopilotAccountStore } from '../copilot-accounts/store.js'
import { registerCopilotAccountRoutes } from './routes/copilot-accounts.js'
import { registerHostLoginRoutes } from './routes/host-logins.js'
import { HostLogins } from '../host-logins.js'
import { registerOpencodeProviderRoutes } from './routes/opencode-providers.js'
import { OpencodeCustomProviders } from '../agents/opencode/custom-providers.js'
import { OpencodeModelFilter } from '../agents/opencode/model-filter.js'
import type { AntigravityAccountStore } from '../antigravity-accounts/store.js'
import { registerAttachmentRoutes } from './routes/attachments.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerAntigravitySessionRoutes } from './routes/antigravity-sessions.js'
import { registerOpencodeSessionRoutes } from './routes/opencode-sessions.js'
import { registerCopilotSessionRoutes } from './routes/copilot-sessions.js'
import { registerClaudeSessionRoutes } from './routes/claude-sessions.js'
import { registerCardRoutes } from './routes/cards.js'
import { registerTopicRoutes } from './routes/topics.js'
import { registerBoardLinkRoutes } from './routes/board-link.js'
import type { BoardSync } from '../board/board-sync.js'
import { registerConversationRoutes } from './routes/conversations.js'
import { registerExportRoutes } from './routes/exports.js'
import { registerSessionMessageRoutes } from './routes/session-messages.js'
import { registerFileRoutes } from './routes/files.js'
import { registerGitActionRoutes } from './routes/git-actions.js'
import { registerGitViewRoutes } from './routes/git-views.js'
import { registerCheckpointRoutes } from './routes/checkpoints.js'
import { registerFsRoutes } from './routes/fs.js'
import { registerHealthRoutes } from './routes/health.js'
import { registerPaletteRoutes } from './routes/palette.js'
import { registerProjectRoutes } from './routes/projects.js'
import { registerPushRoutes } from './routes/push.js'
import { registerDecisionRoutes } from './routes/decisions.js'
import { registerNotificationRoutes } from './routes/notifications.js'
import type { DecisionService } from '../decisions/service.js'
import { NotificationActions } from '../notifications/actions.js'
import type { Notifications } from '../notifications/dispatcher.js'
import { registerSearchRoutes } from './routes/search.js'
import { registerSettingsRoutes } from './routes/settings.js'
import { registerSttRoutes } from './routes/stt.js'
import { registerVoiceRoutes } from './routes/voice.js'
import { registerSystemRoutes } from './routes/system.js'
import { detectChannel } from '../update/channel.js'
import { UpdateNotices } from '../update/notices.js'
import { ReleaseChecker } from '../update/release-checker.js'
import { registerServiceRoutes } from './routes/services.js'
import { registerResourceRoutes } from './routes/resources.js'
import { registerStorageRoutes } from './routes/storage.js'
import type { StorageService } from '../storage/service.js'
import { registerTerminalRoutes } from './routes/terminals.js'
import { registerTreeRoutes } from './routes/tree.js'
import { registerUserSettingsRoutes } from './routes/user-settings.js'
import { registerUserRoutes } from './routes/users.js'
import { registerWorktreeRoutes } from './routes/worktrees.js'
import type { WorktreeCleanup } from '../worktrees/cleanup.js'
import type { WorktreeStatusService } from '../worktrees/status-service.js'

/**
 * Routes accessible without a session. Everything else requires a user.
 *
 * This includes the instance profile: the interface needs it before rendering
 * anything, including the login page.
 */
const PUBLIC_ROUTES = new Set(['/api/auth/login', '/api/auth/setup', '/api/health', '/api/system/instance'])

/**
 * Public API reserved for tokens.
 *
 * The boundary works both ways: cookies cannot enter and tokens cannot leave
 * this prefix. Interface DTOs can evolve without becoming a public contract,
 * and stolen tokens cannot reach account administration.
 */
const API_V1_PREFIX = '/api/v1/'

import { BROWSER_CDP_PREFIX, type BrowserManager } from '../browser/manager.js'
import { registerBrowserRoutes } from '../browser/routes.js'
import type { UserBrowserHub } from '../user-browser/hub.js'
import type { UserBrowserOffers } from '../user-browser/offers.js'
import { registerUserBrowserRoutes, registerUserBrowserSettingsRoutes } from '../user-browser/routes.js'
import type { PreviewService } from '../previews/service.js'
import { registerPreviewRoutes } from '../previews/routes.js'
export async function buildApp(
  ctx: AppContext,
  log: EventLog,
  sessions: SessionManager,
  registry: AgentRegistry,
  attachments: AttachmentStore,
  terminals: TerminalManager,
  push: PushService,
  secrets: SecretStore,
  gitCredentials: GitCredentialStore,
  claudeAccounts: ClaudeAccountStore,
  claudeLogin: ClaudeLoginService,
  codexAccounts: { store: CodexAccountStore; homes: CodexAccountHomes },
  codexLogin: CodexLoginService,
  grokAccounts: { store: GrokAccountStore; homes: GrokAccountHomes },
  antigravityAccounts: { store: AntigravityAccountStore; homes: AntigravityAccountHomes },
  grokLogin: GrokLoginService,
  antigravityLogin: AntigravityLoginService,
  copilotAccounts: { store: CopilotAccountStore; homes: CopilotAccountHomes },
  copilotLogin: CopilotLoginService,
  webhooks: WebhookService,
  scheduler: Scheduler,
  relay: SessionRelay,
  tasks: TaskScheduler,
  actions: ActionRunner,
  automations: AutomationReceiver,
  board: BoardSync,
  notifications: Notifications,
  decisions: DecisionService,
  worktreeStatus: WorktreeStatusService,
  worktreeCleanup: WorktreeCleanup,
  benchmarkRunner: BenchmarkRunner,
  prices: PriceCatalog,
  turnUsage: TurnUsageRecorder,
  /** Absent in tests that do not exercise agent browsers. */
  browsers: BrowserManager | null = null,
  previews: PreviewService | null = null,
  /** Shared with `AgentRequests` for agents' skill proposals; built here when absent (tests). */
  skills: { library: SkillLibrary; sources: SkillSources } | null = null,
  /** Settings › Storage; absent in tests that do not exercise it. */
  storage: StorageService | null = null,
  /** OAuth sign-ins to MCP servers; built here with a throwaway key when absent (tests). */
  mcpOAuth: McpOAuthService | null = null,
  /** The user's own browsers through the Sillage extension, and agents' offers to set one up; absent in tests that do not exercise them. */
  userBrowsers: { hub: UserBrowserHub; offers: UserBrowserOffers } | null = null,
  /** Shared with agents turning the news on at the person's request; built here when absent (tests). */
  newsService: NewsService | null = null,
): Promise<FastifyInstance> {
  const oauth = mcpOAuth ?? new McpOAuthService(ctx.db, randomBytes(32), secrets)
  const app = Fastify({
    logger: {
      level: process.env.SILLAGE_LOG_LEVEL ?? 'info',
      // Fastify keeps its own `res` and `err` serializers alongside this one.
      serializers: { req: serializeRequest },
      transport:
        process.env.NODE_ENV === 'production'
          ? undefined
          : { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } },
    },
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,
  })

  registerErrorHandler(app)
  // Only Desktop has a launcher-owned port to forward through Tailscale Serve.
  const remoteAccess = INSTANCE_PROFILE === 'desktop' ? new RemoteAccessService(ctx.db, new SystemTailscaleCli(), app.log) : null
  app.decorate('remoteAccess', remoteAccess)
  if (remoteAccess) registerLocalOriginGuard(app, remoteAccess)

  /**
   * Nothing compressed responses along the path: neither Sillage nor its nginx
   * proxy, whose default `gzip_types` only includes `text/html`. Long conversations
   * reread uncompressed journals, up to 32 MB, especially noticeable remotely
   * where home upload bandwidth is the bottleneck.
   *
   * Keep the level low: level 1 reduces 32 MB to 14 MB; level 6 saves only another
   * 0.6 MB while doubling CPU time in the daemon already hosting the CLIs.
   */
  await app.register(compress, { global: true, zlibOptions: { level: 1 }, threshold: 1024 })
  await app.register(cookie)
  await app.register(multipart, {
    limits: { files: 1, fileSize: MAX_ATTACHMENT_BYTES },
  })

  registerSecurityHeaders(app)
  registerIdentityHook(app, ctx)
  if (!remoteAccess) registerServerOriginGuard(app, () => publicUrlOf(ctx.db, ctx.config))

  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/')) return
    const path = request.url.split('?')[0] ?? request.url
    if (PUBLIC_ROUTES.has(path) || path === '/api/auth/logout') return
    // Webhooks have neither sessions nor tokens: their signature authenticates them.
    if (path.startsWith(HOOKS_PREFIX)) return
    // Benchmark previews run in an opaque origin without cookies: the run's token authorizes them.
    if (path.startsWith(BENCHMARK_PREVIEW_PREFIX) && request.method === 'GET') return
    // An agent's Playwright MCP has no session: the conversation's token in the URL authorizes it.
    if (path.startsWith(BROWSER_CDP_PREFIX) && request.method === 'GET') return
    // The Sillage extension proves its device secret in its own handshake; the browser tools and
    // the CDP relay present their conversation's token.
    if (path === USER_BROWSER_EXTENSION_PATH && request.method === 'GET') return
    if (path.startsWith(USER_BROWSER_CDP_PREFIX) && request.method === 'GET') return
    if (path.startsWith(USER_BROWSER_AGENT_PREFIX) && request.method === 'POST') return
    // A CLI reaching an OAuth MCP server: the conversation's relay token authorizes it.
    if (path.startsWith(MCP_PROXY_PREFIX)) return
    // The provider's redirect: its single-use state names who signed in (`mcp-oauth/routes.ts`).
    if (path === MCP_OAUTH_CALLBACK_PATH && request.method === 'GET') return

    if (path.startsWith(API_V1_PREFIX)) {
      if (!request.apiToken) {
        throw new HttpError(401, 'api_token_required', 'This API requires a bearer token.')
      }
      return
    }

    if (request.apiToken) {
      throw new HttpError(
        403,
        'token_outside_api',
        'A bearer token only grants access to /api/v1.',
      )
    }
    if (!request.user) throw unauthorized()
  })

  registerHealthRoutes(app)
  registerAuthRoutes(app, ctx)
  registerProjectRoutes(app, ctx, attachments, new CloneJobs(), terminals, sessions)
  registerConversationRoutes(app, ctx, log, sessions, registry, attachments, webhooks, prices)
  registerExportRoutes(app, ctx, log)
  registerCheckpointRoutes(app, ctx, sessions)
  registerSessionMessageRoutes(app, ctx, relay)
  registerClaudeSessionRoutes(app, ctx, log, sessions, registry)
  registerAntigravitySessionRoutes(app, ctx, sessions, registry)
  registerOpencodeSessionRoutes(app, ctx, sessions, registry)
  registerCopilotSessionRoutes(app, ctx, sessions, registry)
  registerFsRoutes(app, ctx)
  const cliInstaller = new CliInstaller(ctx.config.paths.agents, {
    acquire: async (kind) => {
      const release = await sessions.prepareCliUpdate(kind)
      if (!release) return null
      // The providers page keeps an OpenCode server for a moment: it must not hold the binary.
      if (kind === 'opencode') (registry.adapter('opencode') as OpencodeAdapter).providers.reset()
      try {
        // A queued update may wait for hours; a manual upgrade meanwhile must not be undone.
        const installed = await registry.adapter(kind).cli.describe(true)
        if (installed.version && (compareCliVersions(installed.version, PREFERRED_CLI_RELEASES[kind].version) ?? 0) > 0) {
          throw new HttpError(409, 'cli_newer_version', 'A newer version is already installed. Sillage will not downgrade it.')
        }
        return release
      } catch (err) {
        release()
        throw err
      }
    },
    onInstalled: async (kind) => {
      const adapter = registry.adapter(kind)
      adapter.cli.invalidate()
      adapter.invalidateCatalogs?.()
      const installed = await adapter.cli.describe(true)
      if (!installed.managed || installed.version !== PREFERRED_CLI_RELEASES[kind].version) {
        throw new HttpError(502, 'cli_install_verification', 'Could not verify {label} {version} after installation (found: {found}).',
          { label: adapter.label, version: PREFERRED_CLI_RELEASES[kind].version, found: installed.version ?? '?' })
      }
    },
  })
  app.addHook('onClose', async () => { cliInstaller.close() })
  const quotas = new QuotaBoard(ctx.db, log)
  app.addHook('onReady', async () => { quotas.start() })
  app.addHook('onClose', async () => { quotas.stop() })
  registerAgentRoutes(
    app,
    ctx,
    registry,
    cliInstaller,
    claudeAccounts,
    codexAccounts,
    grokAccounts,
    antigravityAccounts,
    copilotAccounts,
    prices,
    quotas,
  )
  registerQuotaRoutes(app, ctx, quotas, {
    claude: claudeAccounts,
    codex: codexAccounts.store,
    grok: grokAccounts.store,
    copilot: copilotAccounts.store,
    antigravity: antigravityAccounts.store,
  })
  registerMcpRoutes(app, ctx, (serverId, formerProjectId) => sessions.reloadMcpServer(serverId, formerProjectId), { log, secrets, sessions }, oauth)
  await registerMcpOAuthRoutes(app, ctx, oauth, secrets, (serverId) => sessions.reloadMcpServer(serverId))
  // Sources read the library to install skills; the library reads source catalogs
  // to detect updates, so initialize sources first.
  const { library: skillLibrary, sources: skillSources } = skills ?? createSkillLibrary(ctx, sessions)
  registerSkillLibraryRoutes(app, ctx, skillLibrary)
  registerInstructionRoutes(app, ctx)
  registerMemoryRoutes(app, ctx)
  registerDiscussionRoutes(app, ctx)
  registerSkillSourceRoutes(app, ctx, skillLibrary, skillSources)
  registerSkillInstallRoutes(app, ctx, { log, library: skillLibrary, sources: skillSources, sessions })
  registerSecretRoutes(app, ctx, secrets)
  const repoCatalog = new GitHubRepoCatalog()
  registerGitCredentialRoutes(app, gitCredentials, repoCatalog)
  // Stateless beside the agent-side instance in main.ts: the open request lives in the journal.
  registerGitAccessRoutes(app, ctx, { log, requests: new GitAccessRequests(log, sessions, gitCredentials), credentials: gitCredentials, catalog: repoCatalog })
  // Stateless too: a welcome conversation's open cards live in its journal.
  registerWelcomeRoutes(app, ctx, new WelcomeConversations(ctx, log, sessions, registry, INSTANCE_PROFILE))
  // So do agents' offers to turn a feature on.
  registerFeatureProposalRoutes(app, ctx, new FeatureProposals(ctx.db, log, INSTANCE_PROFILE, { settingsChanged: (userId) => notifications.settingsChanged(userId) }))
  const claudeHostStatus = new ClaudeHostStatus(ctx.db, () => registry.adapter('claude').cli.executable(), notifications, undefined, ctx.config.agents.claude.enabled)
  app.addHook('onReady', async () => { claudeHostStatus.start(app.log) })
  app.addHook('onClose', async () => { claudeHostStatus.stop() })
  // A renewed host sign-in must show at once, not after the five-minute cache.
  claudeLogin.onHostSignedIn(async () => { await claudeHostStatus.read(true) })
  registerClaudeAccountRoutes(app, claudeAccounts, claudeLogin, claudeHostStatus)
  // Disabled Claude launches nothing, a sandbox check included.
  registerClaudeSandboxRoutes(app, ctx.config.agents.claude.enabled ? new ClaudeSandboxSupport(() => registry.adapter('claude').cli.executable()) : null)
  registerCodexAccountRoutes(app, codexAccounts.store, codexLogin)
  registerGrokAccountRoutes(app, grokAccounts.store, grokLogin)
  registerAntigravityAccountRoutes(app, antigravityAccounts.store, antigravityLogin)
  registerCopilotAccountRoutes(app, copilotAccounts.store, copilotLogin)
  registerHostLoginRoutes(app, new HostLogins({ codex: codexLogin, grok: grokLogin, copilot: copilotLogin }))
  const opencode = registry.adapter('opencode') as OpencodeAdapter
  const opencodeCustomProviders = new OpencodeCustomProviders(ctx.db, () => {
    opencode.providers.reset()
    opencode.invalidateCatalogs()
  })
  opencode.useDeclaredProviders(() => opencodeCustomProviders.config())
  const opencodeModelFilter = new OpencodeModelFilter(ctx.db)
  opencode.useShownModels(() => opencodeModelFilter.read())
  app.addHook('onClose', async () => { opencode.providers.close() })
  registerOpencodeProviderRoutes(app, opencode.providers, opencodeCustomProviders, {
    list: (force) => opencode.providerModels(force),
    set: (provider, shown) => opencodeModelFilter.set(provider, shown),
  })
  registerWorktreeRoutes(app, ctx, worktreeStatus, worktreeCleanup)
  registerCardRoutes(app, ctx, attachments, board)
  registerTopicRoutes(app, ctx, sessions.statusBus)
  registerBoardLinkRoutes(app, ctx, board)
  registerUserRoutes(app, ctx)
  registerApiTokenRoutes(app, ctx, registry)
  registerV1Routes(app, ctx, log, sessions, registry, webhooks)
  registerAttachmentRoutes(app, attachments, ctx)
  registerPushRoutes(app, push)
  registerDecisionRoutes(app, decisions)
  registerNotificationRoutes(app, ctx, notifications, new NotificationActions(ctx, notifications, decisions, tasks, actions))
  registerSearchRoutes(app, ctx)
  registerPaletteRoutes(app, ctx, skillLibrary)
  registerSettingsRoutes(app, ctx, scheduler)
  registerScheduleRoutes(app, ctx, sessions, registry, tasks, automations)
  registerBenchmarkRoutes(app, ctx, benchmarkRunner)
  registerBenchmarkPresetRoutes(app, ctx, prices)
  registerConsumptionRoutes(app, ctx, prices, turnUsage)
  registerAutomationRoutes(app, ctx, automations)
  registerActionRoutes(app, ctx, sessions, actions)
  registerSttRoutes(app, ctx, secrets)
  registerVoiceRoutes(app, ctx, secrets)
  const news = registerNewsRoutes(app, ctx, newsService ?? undefined)
  registerUserSettingsRoutes(app, ctx, {
    appearanceChanged: (userId) => userBrowsers?.hub.themeChanged(userId),
    newsEnabled: () => detach(news.refreshSubscribed(), 'news refresh'),
    userBrowserOff: (userId) => userBrowsers?.hub.switchedOff(userId),
  })
  registerRadioRoutes(app, ctx)
  // One release check shared by About and the update notice: GitHub allows 60 unauthenticated requests an hour.
  const releases = new ReleaseChecker()
  registerSystemRoutes(app, ctx, releases)
  const updateNotices = new UpdateNotices(ctx.db, releases, notifications, detectChannel())
  app.addHook('onReady', async () => { updateNotices.start(app.log) })
  app.addHook('onClose', async () => { updateNotices.stop() })
  if (remoteAccess) registerRemoteAccessRoutes(app, remoteAccess)
  // Agents' background shells stop through their CLI, which then does not wake the agent.
  const stopCliTask = (conversationId: string, taskId: string) => sessions.stopBackgroundTask(conversationId, taskId)
  registerServiceRoutes(app, ctx, stopCliTask)
  registerResourceRoutes(app, ctx)
  if (storage) registerStorageRoutes(app, storage)
  registerPreviewRoutes(app, ctx, previews, stopCliTask)
  registerTreeRoutes(app, ctx)
  registerFileRoutes(app, ctx)
  registerGitViewRoutes(app, ctx)
  registerGitActionRoutes(app, ctx, worktreeStatus)
  registerTerminalRoutes(app, ctx, sessions, terminals)
  await registerWebSocketHub(app, ctx, log, sessions, notifications)
  // After the hub, which registers the websocket plugin required by terminals.
  registerTerminalHub(app, ctx, terminals)
  registerListenHub(app, ctx, secrets)
  if (browsers) registerBrowserRoutes(app, ctx, browsers, sessions)
  if (userBrowsers) {
    registerUserBrowserRoutes(app, userBrowsers.hub)
    registerUserBrowserSettingsRoutes(app, ctx, userBrowsers.hub, userBrowsers.offers)
  }

  await registerWebClient(app, ctx)

  return app
}

/**
 * The built frontend is served statically by this process, without a frontend
 * Node server. During development, Vite serves the UI and proxies /api, so dist/
 * is absent and we simply return JSON.
 */
export async function registerWebClient(app: FastifyInstance, ctx: Pick<AppContext, 'config'>): Promise<void> {
  const indexPath = join(ctx.config.paths.webRoot, 'index.html')
  const hasBuild = existsSync(indexPath)

  if (hasBuild) {
    await app.register(fastifyStatic, {
      root: ctx.config.paths.webRoot,
      index: false,
      // The plugin's built-in cache-control would overwrite the value from setHeaders.
      cacheControl: false,
      /**
       * Only `assets/` files have hashed names and can be cached permanently.
       * Everything else (index.html, sw.js, manifest, icons) keeps a stable name;
       * immutable caching would prevent updates, including service worker updates.
       */
      setHeaders: (res, path) => {
        const hashed = path.includes(`${sep}assets${sep}`)
        res.setHeader(
          'cache-control',
          hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
        )
      },
    })

    // Without an index, the static plugin returns 403 at the root instead of delegating.
    app.get('/', (_request, reply) => reply.sendFile('index.html'))
  }

  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0] ?? request.url
    // Missing assets must return 404 rather than HTML; otherwise browsers report a
    // MIME type error instead of the actual problem.
    const looksLikeAsset = /\.[a-z0-9]+$/i.test(path)

    if (path.startsWith('/api/') || path.startsWith('/s/') || looksLikeAsset || !hasBuild) {
      return reply.status(404).send({ error: { code: 'not_found', message: 'Route inconnue.' } })
    }
    // SPA fallback: react-router handles client-side routes.
    return reply.sendFile('index.html')
  })
}

/**
 * Sources read the library to install skills; the library reads source catalogs to detect
 * updates, so sources come first. Writes reload the skills of open sessions.
 */
export function createSkillLibrary(ctx: AppContext, sessions: Pick<SessionManager, 'reloadSkillLibrary'>): { library: SkillLibrary; sources: SkillSources } {
  const sources = new SkillSources(ctx.db, ctx.config.paths.skillSourcesCache)
  const library = new SkillLibrary(ctx.db, ctx.config.paths.skillLibrary, (projectId) => sessions.reloadSkillLibrary(projectId), sources)
  return { library, sources }
}

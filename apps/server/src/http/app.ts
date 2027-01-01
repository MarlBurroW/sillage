import { compareCliVersions, PREFERRED_CLI_RELEASES, USER_BROWSER_AGENT_PREFIX, USER_BROWSER_CDP_PREFIX, USER_BROWSER_EXTENSION_PATH } from '@sillage/protocol'
import { registerDiscussionRoutes } from './routes/discussions.js'
import { registerNewsRoutes } from './routes/news.js'
import { registerRadioRoutes } from './routes/radio.js'
import { existsSync } from 'node:fs'
import { join, sep } from 'node:path'
import compress from '@fastify/compress'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyInstance } from 'fastify'
import type { OpencodeAdapter } from '../agents/opencode/adapter.js'
import { alignInstalledClis, needsCliUpgrade } from '../agents/cli-alignment.js'
import { CliInstaller } from '../agents/cli-install.js'
import { registerListenHub } from '../ws/listen-hub.js'
import { registerTerminalHub } from '../ws/terminal-hub.js'
import { registerWebSocketHub } from '../ws/hub.js'
import { BENCHMARK_PREVIEW_PREFIX, MAX_ATTACHMENT_BYTES, MCP_HTTP_PATH } from '@sillage/protocol'
import type { Services } from '../composition.js'
import { LifecycleRegistry } from '../lifecycle/registry.js'
import type { AppContext } from './context.js'
import { DomainError, errorBody, registerErrorHandler, unauthorized, forbidden, conflict } from './errors.js'
import { challengeMcp, registerMcpProvider } from '../mcp-provider/routes.js'
import { registerIdentityHook } from './identity.js'
import { registerLocalOriginGuard } from './local-origin.js'
import { registerServerOriginGuard } from './server-origin.js'
import { registerSecurityHeaders } from './security-headers.js'
import { publicUrlOf } from '../settings/app-settings.js'
import { INSTANCE_PROFILE, instanceCapabilities } from '../instance/profile.js'
import { RemoteAccessService } from '../remote-access/service.js'
import { SystemTailscaleCli } from '../remote-access/tailscale.js'
import { registerMachineRoutes, registerMachineChannels } from './routes/machines.js'
import { ACTIVITY, CHANNEL, CLAIM } from '../machines/transport.js'
import { registerRemoteAccessRoutes } from './routes/remote-access.js'
import { registerApiTokenRoutes } from './routes/api-tokens.js'
import { registerV1Routes } from './v1/index.js'
import { registerBenchmarkRoutes } from './routes/benchmarks.js'
import { registerBenchmarkPresetRoutes } from './routes/benchmark-presets.js'
import { registerConsumptionRoutes } from './routes/consumption.js'
import { registerQuotaRoutes } from './routes/quotas.js'
import { registerScheduleRoutes } from './routes/schedules.js'
import { registerActionRoutes } from './routes/actions.js'
import { HOOKS_PREFIX, registerAutomationRoutes } from './routes/automations.js'
import { registerAgentRoutes } from './routes/agents.js'
import { registerAcpAgentRoutes } from './routes/acp-agents.js'
import { registerAcpRegistryRoutes } from './routes/acp-registry.js'
import { registerAcpSignInRoutes } from './routes/acp-sign-in.js'
import { registerMcpRoutes } from './routes/mcp.js'
import { MCP_PROXY_PREFIX, registerMcpOAuthRoutes } from '../mcp-oauth/routes.js'
import { MCP_OAUTH_CALLBACK_PATH } from '../mcp-oauth/service.js'
import { registerInstructionRoutes } from './routes/instructions.js'
import { registerMemoryRoutes } from './routes/memory.js'
import { registerSkillLibraryRoutes } from './routes/skill-library.js'
import { registerSkillSourceRoutes } from './routes/skill-sources.js'
import { registerSkillInstallRoutes } from './routes/skill-installs.js'
import { registerSecretRoutes } from './routes/secrets.js'
import { registerGitAccessRoutes, registerGitCredentialRoutes } from './routes/git-credentials.js'
import { registerWelcomeRoutes } from './routes/welcome.js'
import { registerFeatureProposalRoutes } from './routes/feature-proposals.js'
import { FeatureProposals } from '../features/proposals.js'
import { WelcomeConversations } from '../welcome/cards.js'
import { GitAccessRequests } from '../git-credentials/access-requests.js'
import { registerClaudeAccountRoutes } from './routes/claude-accounts.js'
import { registerClaudeSandboxRoutes } from './routes/claude-sandbox.js'
import { registerAllHomeAccountRoutes } from './routes/home-accounts.js'
import { CloneJobs } from '../clone-jobs.js'
import { detach } from '../detach.js'
import { GitHubRepoCatalog } from '../git-credentials/github.js'
import { ClaudeHostStatus } from '../claude-accounts/host-status.js'
import { registerHostLoginRoutes } from './routes/host-logins.js'
import { HostLogins } from '../host-logins.js'
import { registerOpencodeProviderRoutes } from './routes/opencode-providers.js'
import { registerAttachmentRoutes } from './routes/attachments.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerNativeSessionImportRoutes } from './routes/native-sessions.js'
import { registerClaudeSessionRoutes } from './routes/claude-sessions.js'
import { registerCardRoutes } from './routes/cards.js'
import { registerTopicRoutes } from './routes/topics.js'
import { registerBoardLinkRoutes } from './routes/board-link.js'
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
import { registerRestartResumeRoutes } from './routes/restart-resumes.js'
import { registerDecisionRoutes } from './routes/decisions.js'
import { registerNotificationRoutes } from './routes/notifications.js'
import { NotificationActions } from '../notifications/actions.js'
import { registerSearchRoutes } from './routes/search.js'
import { registerSettingsRoutes } from './routes/settings.js'
import { registerSttRoutes } from './routes/stt.js'
import { registerVoiceRoutes } from './routes/voice.js'
import { registerSystemRoutes } from './routes/system.js'
import { detectChannel, installDir } from '../update/channel.js'
import { UpdateNotices } from '../update/notices.js'
import { ReleaseChecker } from '../update/release-checker.js'
import { registerServiceRoutes } from './routes/services.js'
import { registerResourceRoutes } from './routes/resources.js'
import { registerStorageRoutes } from './routes/storage.js'
import { registerTerminalRoutes } from './routes/terminals.js'
import { registerTreeRoutes } from './routes/tree.js'
import { registerUserSettingsRoutes } from './routes/user-settings.js'
import { registerUserRoutes } from './routes/users.js'
import { registerPullRequestInboxRoutes } from './routes/pull-request-inbox.js'
import { registerPullRequestRoutes } from './routes/pull-requests.js'
import { registerReviewGuideRoutes } from './routes/review-guides.js'
import { registerWorktreeRoutes } from './routes/worktrees.js'

/**
 * Routes accessible without a session. Everything else requires a user.
 *
 * This includes the instance profile: the interface needs it before rendering
 * anything, including the login page.
 */
const PUBLIC_ROUTES = new Set([CLAIM, ACTIVITY, CHANNEL, '/api/auth/login', '/api/auth/setup', '/api/health', '/api/system/instance'])

/**
 * Public API reserved for tokens.
 *
 * The boundary works both ways: cookies cannot enter and tokens cannot leave
 * this prefix. Interface DTOs can evolve without becoming a public contract,
 * and stolen tokens cannot reach account administration.
 */
const API_V1_PREFIX = '/api/v1/'

import { BROWSER_CDP_PREFIX } from '../browser/manager.js'
import { registerBrowserRoutes } from '../browser/routes.js'
import { registerUserBrowserRoutes, registerUserBrowserSettingsRoutes } from '../user-browser/routes.js'
import { registerPreviewRoutes } from '../previews/routes.js'

/**
 * The HTTP application over the daemon's services (`composition.ts`). Each registration takes what
 * it uses from `services` by name; what only HTTP needs (installers, release checks) is
 * built here and registered in `app.lifecycle`, last of which the server itself: `startServices`
 * starts them once the daemon's services run, and `stopServices` stops them in reverse once the
 * daemon's have stopped, the server first, so no request reaches what has stopped.
 */
export async function buildApp(services: Services): Promise<FastifyInstance> {
  const {
    log, sessions, registry, quotas, attachments, terminals, push, secrets, gitCredentials, accounts, scheduler, relay, tasks,
    actions, automations, board, notifications, decisions, worktreeStatus, worktreeCleanup, benchmarkRunner, prices,
    turnUsage, browsers, parakeet, previews, storage, mcpOAuth: oauth, userBrowsers, userBrowserOffers, acpAgents,
  } = services
  const ctx: AppContext = { db: services.db, config: services.config }
  const child = (subsystem: string) => services.logger.child({ subsystem })
  const app = Fastify({
    // The daemon's root logger (`main.ts`), its level, format and redaction with it: requests and
    // routes log under `http`, beside every other part of the daemon.
    loggerInstance: child('http'),
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,
  })

  const lifecycle = new LifecycleRegistry(child('lifecycle'))
  app.decorate('lifecycle', lifecycle)
  registerErrorHandler(app)
  // Only Desktop has a launcher-owned port to forward through Tailscale Serve.
  const remoteAccess = instanceCapabilities(INSTANCE_PROFILE).remoteAccess ? new RemoteAccessService(ctx.db, new SystemTailscaleCli(), child('remote-access')) : null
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

  app.addHook('onRequest', async (request, reply) => {
    // The route that will answer, not the address as it was written: the router also matches
    // `/%61pi/users` and an absolute address, which would then go unchecked.
    const path = request.routeOptions.url ?? request.url.split('?')[0]!
    if (!path.startsWith('/api/')) return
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
        if (path === MCP_HTTP_PATH) challengeMcp(ctx, request, reply)
        throw new DomainError('api_token_required', 'This API requires a bearer token.', { status: 401 })
      }
      return
    }

    if (request.apiToken) {
      throw forbidden(
        'token_outside_api',
        'A bearer token only grants access to /api/v1.',
      )
    }
    if (!request.user) throw unauthorized()
  })

  await registerMcpProvider(app, ctx)
  registerHealthRoutes(app, lifecycle)
  registerAuthRoutes(app, ctx)
  registerProjectRoutes(app, ctx, { attachments, cloneJobs: new CloneJobs(), terminals, sessions, events: services.events })
  registerConversationRoutes(app, ctx, services)
  registerExportRoutes(app, ctx, log, lifecycle)
  registerCheckpointRoutes(app, ctx, sessions)
  registerSessionMessageRoutes(app, ctx, relay)
  registerClaudeSessionRoutes(app, ctx, services)
  registerNativeSessionImportRoutes(app, ctx, services)
  registerFsRoutes(app, ctx)
  const cliInstaller = new CliInstaller(ctx.config.paths.agents, {
    acquire: async (kind, source) => {
      const release = await sessions.prepareCliUpdate(kind)
      if (!release) return null
      // The providers page keeps an OpenCode server for a moment: it must not hold the binary.
      if (kind === 'opencode') (registry.adapter('opencode') as OpencodeAdapter).providers.reset()
      try {
        // A queued update may wait for hours; a manual upgrade meanwhile must not be undone.
        const installed = await registry.adapter(kind).cli.describe(true)
        if (source === 'deployment' && !needsCliUpgrade(installed)) {
          release()
          return 'skip'
        }
        if (installed.version && (compareCliVersions(installed.version, PREFERRED_CLI_RELEASES[kind].version) ?? 0) > 0) {
          throw conflict('cli_newer_version', 'A newer version is already installed. Sillage will not downgrade it.')
        }
        return release
      } catch (err) {
        release()
        throw err
      }
    },
    onFailure: (kind, err) => app.log.warn({ kind, err }, 'CLI installation failed'),
    onInstalled: async (kind) => {
      const adapter = registry.adapter(kind)
      adapter.cli.invalidate()
      adapter.invalidateCatalogs?.()
      const installed = await adapter.cli.describe(true)
      // A newer system copy may still run instead: the managed copy is then set aside, installed.
      const managedVersion = installed.managed ? installed.version : installed.managedVersion
      if (managedVersion !== PREFERRED_CLI_RELEASES[kind].version) {
        throw new DomainError('cli_install_verification', 'Could not verify {label} {version} after installation (found: {found}).', { status: 502, params: { label: adapter.label, version: PREFERRED_CLI_RELEASES[kind].version, found: installed.version ?? '?' } })
      }
      app.log.info({ kind, version: managedVersion }, 'CLI installation verified')
    },
  })
  if (detectChannel() === 'installer') {
    app.addHook('onListen', async () => {
      detach(alignInstalledClis(installDir(), ctx.config.paths.data, registry, cliInstaller, child('cli-updates')), 'CLI deployment check')
    })
  }
  lifecycle.add({ name: 'cliInstaller', stop: () => cliInstaller.close() })
  registerAgentRoutes(app, ctx, { registry, installer: cliInstaller, acpAgents, accounts, prices, quotas })
  registerAcpAgentRoutes(app, acpAgents)
  registerAcpSignInRoutes(app, acpAgents)
  registerAcpRegistryRoutes(app, acpAgents)
  registerQuotaRoutes(app, ctx, quotas, accounts)
  registerMcpRoutes(app, ctx, (serverId, formerProjectId) => sessions.reloadMcpServer(serverId, formerProjectId), { log, secrets, sessions }, oauth)
  await registerMcpOAuthRoutes(app, ctx, oauth, secrets, (serverId) => sessions.reloadMcpServer(serverId))
  // Built with the sessions (`createSkillLibrary`): agents' skill proposals share them.
  const { library: skillLibrary, sources: skillSources } = services.skills
  registerSkillLibraryRoutes(app, ctx, skillLibrary)
  registerInstructionRoutes(app, ctx)
  registerMemoryRoutes(app, ctx)
  registerDiscussionRoutes(app, ctx)
  registerSkillSourceRoutes(app, ctx, skillLibrary, skillSources)
  registerSkillInstallRoutes(app, ctx, { log, library: skillLibrary, sources: skillSources, sessions })
  registerSecretRoutes(app, ctx, secrets)
  const repoCatalog = new GitHubRepoCatalog()
  registerGitCredentialRoutes(app, gitCredentials, repoCatalog)
  // Stateless beside the agent-side instance in createServices: the open request lives in the journal.
  registerGitAccessRoutes(app, ctx, { log, requests: new GitAccessRequests(log, sessions, gitCredentials, undefined, child('git-access')), credentials: gitCredentials, catalog: repoCatalog })
  // Stateless too: a welcome conversation's open cards live in its journal.
  registerWelcomeRoutes(app, ctx, new WelcomeConversations(ctx, log, sessions, services.events, registry, INSTANCE_PROFILE))
  // So do agents' offers to turn a feature on.
  registerFeatureProposalRoutes(app, ctx, new FeatureProposals(ctx.db, log, INSTANCE_PROFILE, { settingsChanged: (userId) => notifications.settingsChanged(userId) }))
  const claudeHostStatus = new ClaudeHostStatus(ctx.db, () => registry.adapter('claude').cli.executable(), notifications, undefined, ctx.config.agents.claude.enabled, child('claude-host'))
  lifecycle.add({ name: 'claudeHostStatus', start: () => claudeHostStatus.start(), stop: () => claudeHostStatus.stop() })
  // A renewed host sign-in must show at once, not after the five-minute cache.
  const claude = accounts.kits.claude
  claude.login.onHostSignedIn(async () => { await claudeHostStatus.read(true) })
  registerClaudeAccountRoutes(app, claude.store, claude.login, claudeHostStatus)
  // Disabled Claude launches nothing, a sandbox check included.
  registerClaudeSandboxRoutes(app, ctx.config.agents.claude.enabled ? services.sandboxSupport : null)
  registerAllHomeAccountRoutes(app, accounts.kits)
  registerHostLoginRoutes(app, HostLogins.of(accounts))
  // The adapter reads both stores from `createServices` on: these routes only write them.
  const opencode = registry.adapter('opencode') as OpencodeAdapter
  lifecycle.add({ name: 'opencodeProviders', stop: () => opencode.providers.close() })
  registerOpencodeProviderRoutes(app, opencode.providers, services.opencodeProviders, {
    list: (force) => opencode.providerModels(force),
    set: (provider, shown) => services.opencodeModels.set(provider, shown),
  })
  registerWorktreeRoutes(app, ctx, worktreeStatus, worktreeCleanup)
  registerPullRequestRoutes(app, ctx, services.pullRequests)
  registerPullRequestInboxRoutes(app, services.pullRequestInbox, services.pullRequestWork)
  registerReviewGuideRoutes(app, services.reviewGuides)
  registerCardRoutes(app, ctx, attachments, board)
  registerTopicRoutes(app, ctx, services)
  registerBoardLinkRoutes(app, ctx, board)
  registerUserRoutes(app, ctx)
  registerApiTokenRoutes(app, ctx, registry)
  registerV1Routes(app, ctx, services, lifecycle)
  registerAttachmentRoutes(app, attachments, ctx)
  registerPushRoutes(app, push)
  registerDecisionRoutes(app, decisions)
  registerRestartResumeRoutes(app, services.restartResumes)
  registerNotificationRoutes(app, ctx, notifications, new NotificationActions(ctx, notifications, decisions, tasks, actions))
  registerSearchRoutes(app, ctx)
  registerPaletteRoutes(app, ctx, skillLibrary)
  registerSettingsRoutes(app, ctx, scheduler, services.events)
  registerScheduleRoutes(app, ctx, services)
  registerBenchmarkRoutes(app, ctx, benchmarkRunner)
  registerBenchmarkPresetRoutes(app, ctx, prices)
  registerConsumptionRoutes(app, ctx, prices, turnUsage)
  registerAutomationRoutes(app, ctx, automations, services.events)
  registerActionRoutes(app, ctx, sessions, services.events, actions)
  registerSttRoutes(app, ctx, secrets, parakeet)
  registerVoiceRoutes(app, ctx, secrets, parakeet)
  const news = registerNewsRoutes(app, ctx, services.news)
  lifecycle.add({ name: 'news', start: () => news.start(), stop: () => news.stop() })
  registerUserSettingsRoutes(app, ctx, {
    appearanceChanged: (userId) => userBrowsers.themeChanged(userId),
    newsEnabled: () => detach(news.refreshSubscribed(), 'news refresh'),
    pullRequestWatchOff: (userId) => services.pullRequests.switchedOff(userId),
    userBrowserOff: (userId) => userBrowsers.switchedOff(userId),
  })
  registerRadioRoutes(app, ctx)
  // One release check shared by About and the update notice: GitHub allows 60 unauthenticated requests an hour.
  const releases = new ReleaseChecker()
  registerSystemRoutes(app, ctx, releases)
  const updateNotices = new UpdateNotices(ctx.db, releases, notifications, detectChannel(), child('updates'))
  lifecycle.add({ name: 'updateNotices', start: () => updateNotices.start(), stop: () => updateNotices.stop() })
  lifecycle.add(services.machines.lan)
  lifecycle.add({ name: 'machine-channels', stop: () => services.machines.stopChannels() })
  registerMachineRoutes(app, ctx, services.machines)
  if (remoteAccess) registerRemoteAccessRoutes(app, remoteAccess)
  // Agents' background shells stop through their CLI, which then does not wake the agent.
  const stopCliTask = (conversationId: string, taskId: string) => sessions.stopBackgroundTask(conversationId, taskId)
  registerServiceRoutes(app, ctx, stopCliTask)
  registerResourceRoutes(app, ctx, lifecycle)
  registerStorageRoutes(app, storage)
  registerPreviewRoutes(app, ctx, previews, stopCliTask)
  registerTreeRoutes(app, ctx)
  registerFileRoutes(app, ctx)
  registerGitViewRoutes(app, ctx)
  registerGitActionRoutes(app, ctx, worktreeStatus)
  registerTerminalRoutes(app, ctx, sessions, terminals)
  await registerWebSocketHub(app, ctx, services)
  // After the hub, which registers the websocket plugin required by terminals.
  registerTerminalHub(app, ctx, terminals)
  registerMachineChannels(app, services.machines)
  registerListenHub(app, ctx, secrets)
  registerBrowserRoutes(app, ctx, { browsers, browserSignins: services.browserSignins, sessions })
  registerUserBrowserRoutes(app, userBrowsers)
  registerUserBrowserSettingsRoutes(app, ctx, userBrowsers, userBrowserOffers)

  await registerWebClient(app, ctx)

  // Registered last, so stopped first of the HTTP application's: the server stops taking
  // requests and closes its connections (the WebSocket hub's own hook), then what it served stops.
  lifecycle.add({ name: 'http', stop: () => app.close() })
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
      return reply.status(404).send(errorBody('not_found', 'Unknown route.'))
    }
    // SPA fallback: react-router handles client-side routes.
    return reply.sendFile('index.html')
  })
}

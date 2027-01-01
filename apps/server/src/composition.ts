import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { openDatabase, type Db, type SqliteHandle } from '@sillage/db'
import { PreviewService } from './previews/service.js'
import { UserBrowserOffers } from './user-browser/offers.js'
import { createUserBrowserHub } from './user-browser/service.js'
import type { UserBrowserHub } from './user-browser/hub.js'
import { BrowserManager, browserOutputRoot } from './browser/manager.js'
import { handToolsToWarmSessions } from './browser/agent-access.js'
import { ParakeetService } from './voice/parakeet/service.js'
import { BrowserSigninRequests } from './browser/signin-requests.js'
import { GitAccessRequests } from './git-credentials/access-requests.js'
import type { OpencodeAdapter } from './agents/opencode/adapter.js'
import { OpencodeCustomProviders } from './agents/opencode/custom-providers.js'
import { OpencodeModelFilter } from './agents/opencode/model-filter.js'
import { familyWantedAnywhere } from './agents/agent-tools.js'
import { ClaudeSandboxSupport } from './agents/claude/sandbox-support.js'
import { createAgentRegistry, type AgentRegistry } from './agents/registry.js'
import { checkAgent } from './agents/acp/generic/handshake.js'
import { AcpAgents } from './acp-agents/service.js'
import { purgeIdempotencyKeys } from './auth/api-tokens.js'
import { WebhookService } from './webhooks/service.js'
import { purgeExpiredSessions } from './auth/sessions.js'
import type { Config } from './config.js'
import type { AppContext } from './context.js'
import { AttachmentStore } from './attachments/store.js'
import { ActionRunner } from './actions/actions.js'
import { AutomationReceiver } from './automations/receiver.js'
import { BoardSync } from './board/board-sync.js'
import { BoardResponder } from './board/responder.js'
import { AppEvents } from './events/app-events.js'
import { processOrigins } from './services/origins.js'
import { readSessionMemory } from './settings/app-settings.js'
import { SessionScopes, sessionLimits, useSessionScopes } from './platform/session-scopes.js'
import { sessionMemoryNotices } from './sessions/memory-notices.js'
import { discardUnfinishedCopies, EventLog } from './events/event-log.js'
import { JournalMedia } from './events/journal-media.js'
import { JournalMediaMaintenance } from './events/journal-media-maintenance.js'
import { runPendingCompaction } from './storage/compaction.js'
import { StorageService } from './storage/service.js'
import { deleteConversation } from './conversations/delete.js'
import { INSTANCE_PROFILE, instanceCapabilities } from './instance/profile.js'
import { WelcomeConversations } from './welcome/cards.js'
import { FeatureProposals } from './features/proposals.js'
import { setupReadiness } from './features/setup.js'
import { NewsService } from './news/service.js'
import { canRestartService } from './restart.js'
import { acquireInstanceLock, type InstanceLock } from './instance/lock.js'
import { CURRENT_VERSION } from './update/version.js'
import { migrationsFolder, runPendingMigrations } from './migrations.js'
import { PushService } from './push/push-service.js'
import { Notifications } from './notifications/dispatcher.js'
import { PresencePort } from './notifications/presence.js'
import { DecisionService } from './decisions/service.js'
import { beginServerRun } from './restart-resume/cuts.js'
import { RestartResumeService } from './restart-resume/service.js'
import { UsageLimitResumeService } from './usage-limits/resume-service.js'
import { registerMaintenanceJobs } from './scheduler/jobs.js'
import { Scheduler } from './scheduler/scheduler.js'
import { TaskScheduler } from './scheduler/task-scheduler.js'
import { BenchmarkRunner } from './benchmarks/runner.js'
import { TurnUsageRecorder } from './consumption/recorder.js'
import { PriceCatalog } from './pricing/catalog.js'
import { PullRequestInbox } from './pull-requests/inbox.js'
import { PullRequestWork } from './pull-requests/work.js'
import { PullRequestWatchService } from './pull-requests/service.js'
import { ReviewGuideService } from './review-guides/service.js'
import { AgentRequests } from './sessions/agent-requests.js'
import { SessionRelay } from './sessions/session-relay.js'
import { GitCredentialStore } from './git-credentials/store.js'
import { userAntigravityHome } from './antigravity-accounts/homes.js'
import { AccountProviders } from './agents/accounts.js'
import { createAccountKits, type AccountKits } from './agents/account-kits.js'
import { McpOAuthService } from './mcp-oauth/service.js'
import { QuotaBoard } from './quotas/board.js'
import { MachinesService } from './machines/service.js'
import { loadOrCreateKey } from './secrets/cipher.js'
import { SecretStore } from './secrets/store.js'
import { SessionDoings } from './sessions/doing.js'
import { SessionManager } from './sessions/session-manager.js'
import { TerminalManager } from './terminals/terminal-manager.js'
import { notifyTerminalBells } from './terminals/bell-notifier.js'
import { backfillCommandPaths } from './worktrees/backfill.js'
import { migrateCardReferenceSyntax } from './board/card-reference-syntax.js'
import { WorktreeCleanup } from './worktrees/cleanup.js'
import { watchMergedCards } from './worktrees/merged-cards.js'
import { WorktreeStatusService } from './worktrees/status-service.js'
import { WorktreeRemoteStatus } from './worktrees/remote-status.js'
import { detach } from './detach.js'
import type { Logger } from './logging/logger.js'
import { BackgroundJobs } from './lifecycle/background-jobs.js'
import { LifecycleRegistry, stopStep, type Lifecycle } from './lifecycle/registry.js'
import { takeHeapReport, watchHeap } from './instance/heap.js'
import { conversationOutputsRoot, migrateLegacyOutputsRoot } from './conversations/outputs.js'
import { MessageFileStore, mockupsRoot } from './mockups/store.js'
import { createSkillLibrary, type SkillLibraryServices } from './skill-library/create.js'

/**
 * Everything the daemon builds once, by name. `buildApp` and the route registrations take what
 * they use from here (`Pick<Services, …>`) instead of a row of positional arguments, where two
 * objects of the same shape could trade places without a compiler error.
 *
 * The secrets key is not a field: only the constructors below read it, and the object handed to
 * the HTTP layer has no reason to carry it.
 */
export interface Services {
  config: Config
  /** The root logger `main.ts` made: each service below logs through a child naming its `subsystem`, Fastify through `http`. */
  logger: Logger
  db: Db
  /** The connection behind `db`, closed last at shutdown; Settings › Storage reads and vacuums through it. */
  sqlite: SqliteHandle
  /** Held from before the first database write; the ordered stop releases it last. */
  lock: InstanceLock
  /** A memory limit for each CLI and terminal, apart from the server's own; idle where systemd cannot give one. */
  memoryScopes: SessionScopes
  /** Journal images as files beside the database, referenced by content hash. */
  journalMediaStore: JournalMedia
  log: EventLog
  /**
   * What changed, announced by the services that change it (lists, statuses, titles, moves): the
   * WebSocket hub presents it to the tabs, the notifications settle requests on statuses.
   */
  events: AppEvents
  journalMedia: JournalMediaMaintenance
  /** Providers declared in Settings › OpenCode › Endpoints, which the OpenCode adapter reads. */
  opencodeProviders: OpencodeCustomProviders
  /** Models offered per OpenCode provider (its Models tab), which the adapter reads too. */
  opencodeModels: OpencodeModelFilter
  /** The agents an administrator added, which the registry lists after the built-in CLIs. */
  acpAgents: AcpAgents
  /** Adapters own catalog and quota caches, which must exist only once. */
  registry: AgentRegistry
  sandboxSupport: ClaudeSandboxSupport
  secrets: SecretStore
  quotas: QuotaBoard
  machines: MachinesService
  gitCredentials: GitCredentialStore
  /** Every agent type's extra accounts, with the stores and logins their own routes need. */
  accounts: AccountProviders<AccountKits>
  turnUsage: TurnUsageRecorder
  prices: PriceCatalog
  sessions: SessionManager
  /** Agent browsers (tool family `browser`). */
  browsers: BrowserManager
  /** Speech written down on this machine, by a model Sillage downloads on request. */
  parakeet: ParakeetService
  /** Agents asking the user to sign in to a site in their browser, answered from a card. */
  browserSignins: BrowserSigninRequests
  /** The user's own browsers (tool family `userBrowser`), driven through the Sillage extension. */
  userBrowsers: UserBrowserHub
  /** Agents' offers to set up the user's browser. */
  userBrowserOffers: UserBrowserOffers
  mcpOAuth: McpOAuthService
  /** Dev-server previews on their own loopback listener: null on Desktop, which opens ports directly. */
  previews: PreviewService | null
  attachments: AttachmentStore
  mockups: MessageFileStore
  terminals: TerminalManager
  actions: ActionRunner
  webhooks: WebhookService
  relay: SessionRelay
  push: PushService
  /** Open tabs as the notifications see them: filled by the WebSocket hub, empty until it registers. */
  presence: PresencePort
  notifications: Notifications
  worktreeStatus: WorktreeStatusService
  decisions: DecisionService
  pullRequests: PullRequestWatchService
  pullRequestInbox: PullRequestInbox
  pullRequestWork: PullRequestWork
  reviewGuides: ReviewGuideService
  usageLimits: UsageLimitResumeService
  restartResumes: RestartResumeService
  worktreeCleanup: WorktreeCleanup
  board: BoardSync
  /** Shared by the skills page and agents' skill proposals. */
  skills: SkillLibraryServices
  agentRequests: AgentRequests
  news: NewsService
  tasks: TaskScheduler
  benchmarkRunner: BenchmarkRunner
  storage: StorageService
  automations: AutomationReceiver
  scheduler: Scheduler
  /** One-off work after boot (history import, backfills), stopped between batches before the database closes. */
  background: BackgroundJobs
  /** Everything above that runs once started, in start order; `stopServices` stops it in reverse. */
  lifecycle: LifecycleRegistry
}

/** What building the services found, logged once they start. */
export interface BootReport {
  /** Left by the previous process of this database if it ran out of JavaScript memory. */
  heapReport: ReturnType<typeof takeHeapReport>
  /** Conversations the previous process left running, now interrupted; their API callers are told at start. */
  recovered: string[]
  /** Uploads never sent, removed at boot. */
  orphans: number
  /** Outputs folders whose conversation is gone, removed at boot. */
  orphanOutputs: number
}

/**
 * Builds every service in dependency order, from a configuration to a migrated database and the
 * objects working on it, each with its own child of `logger`. Nothing starts here: what runs
 * starts in `startServices`, once the HTTP application is built too.
 */
export async function createServices(config: Config, logger: Logger): Promise<{ services: Services; boot: BootReport }> {
  const child = (subsystem: string) => logger.child({ subsystem })
  const bootLog = child('boot')
  for (const dir of [config.paths.attachments, config.paths.worktrees]) {
    mkdirSync(dir, { recursive: true })
  }

  // Before anything touches the database: migrations, purges and restart recovery all rewrite
  // state a running daemon owns. Held for the life of the process.
  const lock = await acquireInstanceLock(config.paths.database, { role: 'daemon', version: CURRENT_VERSION })
  // Under the lock: the report is this database's previous daemon's.
  const heapReports = join(config.paths.data, 'fatal-reports')
  const heapReport = takeHeapReport(heapReports)
  watchHeap(heapReports)
  // Under the lock, since a running daemon writes there; before creating the new root, or the old
  // folder would never move.
  migrateLegacyOutputsRoot(config.paths.data, (message, details) => bootLog.warn(details, message))
  mkdirSync(conversationOutputsRoot(config.paths.data), { recursive: true })
  // A conversion to incremental vacuum planned in Settings › Storage copies the database now,
  // while nothing has it open.
  runPendingCompaction(config.paths.database, config.paths.data, (message, details) => bootLog.info(details ?? {}, message))
  const { db, sqlite } = openDatabase(config.paths.database)
  runPendingMigrations(db, migrationsFolder())
  // Before the backfills and the restart recovery, which read journals across conversations.
  const discardedCopies = discardUnfinishedCopies(db)
  if (discardedCopies > 0) bootLog.info({ forks: discardedCopies }, 'unfinished fork copies removed')
  backfillCommandPaths(db)
  migrateCardReferenceSyntax(db)
  await purgeExpiredSessions(db)
  purgeIdempotencyKeys(db)
  const ctx: AppContext = { db, config }
  // Before any CLI or terminal starts: each gets a memory limit of its own where systemd allows it.
  const memoryScopes = new SessionScopes({ dataDir: config.paths.data, limits: sessionLimits(readSessionMemory(db)), logger: child('memory') })
  await memoryScopes.start()
  useSessionScopes(memoryScopes)

  // Journal images live as files beside the database, referenced by content hash.
  const journalMediaStore = new JournalMedia(join(config.paths.data, 'journal-media'))
  const log = new EventLog(db, journalMediaStore)
  const events = new AppEvents()
  const journalMedia = new JournalMediaMaintenance(db, journalMediaStore, undefined, child('journal-media'))
  // Settings › OpenCode (providers, endpoints, models), read by the OpenCode adapter at every launch and listing. A
  // change restarts what runs without it, through the adapter built just below.
  const opencodeProviders = new OpencodeCustomProviders(db, () => {
    const opencode = registry.adapter('opencode') as OpencodeAdapter
    opencode.providers.reset()
    opencode.invalidateCatalogs()
  })
  const opencodeModels = new OpencodeModelFilter(db)
  // Keys live beside databases rather than inside them, so copying databases alone
  // does not reveal their secrets.
  const encryptionKey = loadOrCreateKey(config.paths.data)
  const secrets = new SecretStore(db, encryptionKey)
  // An edit or a removal stops the agent's sessions, long after `sessions` exists.
  const acpAgents = new AcpAgents({ db, root: config.paths.acpAgents, secrets, check: checkAgent, sessions: () => sessions })
  // Shared by session managers and routes: adapters own catalog and quota caches,
  // which must exist only once.
  const registry = createAgentRegistry(config, {
    opencode: { declaredProviders: () => opencodeProviders.config(), shownModels: () => opencodeModels.read() },
  }, acpAgents)
  const gitCredentials = new GitCredentialStore(db, encryptionKey)
  // Second Claude logins once kept here for usage gauges are unused now that the account
  // token reads usage itself: remove their credentials rather than leave refresh tokens behind.
  rmSync(config.paths.claudeAccounts, { recursive: true, force: true })
  // Every agent type's extra accounts. Logins drive the CLI resolved as conversations do:
  // Sillage-managed binaries take precedence over PATH binaries.
  const accounts = new AccountProviders(createAccountKits({
    db,
    key: encryptionKey,
    paths: config.paths,
    executable: (agent) => registry.adapter(agent).cli.executable(),
    // Called once a sign-in changes, long after `sessions` exists.
    stopAntigravityAccount: (accountId): Promise<void> => sessions.stopAntigravityAccount(accountId),
  }))
  // What each turn consumed, and the public prices the dashboard applies to it.
  const turnUsage = new TurnUsageRecorder(db, undefined, { accounts: config.paths.antigravityAccounts, user: userAntigravityHome() })
  const prices = new PriceCatalog(db)
  const attachments = new AttachmentStore(db, config.paths.attachments, {
    outputs: conversationOutputsRoot(config.paths.data),
    mockups: mockupsRoot(config.paths.data),
    browserOutput: browserOutputRoot(config.paths.data),
  })
  const push = new PushService(db, config.paths.data, config.server.publicUrl, child('push'))
  // Toast on visible-app devices; system notifications elsewhere; every one kept in the history.
  // Built before the sessions that route to it: open tabs come later, when the WebSocket hub
  // fills the presence port, and until then nobody counts as present.
  const presence = new PresencePort()
  const notifications = new Notifications(db, push, { attachments, presence, logger: child('notifications') })
  // Agent browsers (tool family `browser`): launched on the agent's first use, closed when idle.
  // The MCP server installs by itself once a project or the instance turns the family on, and
  // running sessions that started without it get it as soon as it is there (card #234).
  // Followed sites of browser profiles notify when one signs out.
  const browsers = new BrowserManager(db, config, {
    familyWanted: () => familyWantedAnywhere(db, config, 'browser'),
    notifications,
    logger: child('browser'),
  })
  detach(browsers.recover(), 'browser recovery')
  const parakeet = new ParakeetService(config.paths.data)
  // The user's own browsers (tool family `userBrowser`), driven through the Sillage extension.
  // Linking one lets the conversations waiting on an offer go on: the offers need the sessions,
  // which need this hub, so the call reaches them once both exist (a link needs a listening server).
  const userBrowserLog = child('user-browser')
  const userBrowsers = createUserBrowserHub(db, config, {
    linked: (userId, label) => {
      userBrowserOffers.linked(userId, label).catch((err: unknown) => userBrowserLog.warn({ err, userId }, 'browser offers not resumed after a link'))
    },
  })
  // Sign-ins to OAuth MCP servers, encrypted with the secrets key; sessions reach them through its relay.
  const mcpOAuth = new McpOAuthService(db, encryptionKey, secrets)
  const sessions = new SessionManager(db, log, config, registry, secrets, accounts, {
    usage: turnUsage, prices, notifier: notifications, events, browsers, userBrowsers, mcpOAuth, gitCredentials,
  })
  // A renewed host sign-in restarts the idle sessions still running on the old one.
  for (const provider of accounts.all()) provider.login?.onHostSignedIn?.(() => sessions.releaseHostRunners(provider.agent))
  browsers.onToolsReady(() => handToolsToWarmSessions(db, config, browsers, sessions))
  // Agents asking the user to sign in to a site, answered from a card in the conversation.
  const browserSignins = new BrowserSigninRequests(log, sessions, browsers, child('browser'))
  // Dev-server previews on their own loopback listener, through the preview proxy: Desktop has
  // none and opens the servers' ports directly.
  const previews = instanceCapabilities(INSTANCE_PROFILE).previewProxy ? new PreviewService(db, config) : null
  new SessionDoings(log, events)
  const mockups = new MessageFileStore(db, config.paths.data)
  log.subscribeAll((entry) => mockups.observe(entry))
  // A terminal's bell while nobody watches it.
  const terminalLog = child('terminals')
  const terminals = new TerminalManager(config, { bell: notifyTerminalBells(ctx, notifications, terminalLog), logger: terminalLog })
  const memoryNotice = sessionMemoryNotices({ db, log, origins: processOrigins(config.paths.data), notifications })
  memoryScopes.onEvent((event) => detach(memoryNotice(event), 'session memory notice'))
  // Project buttons execute commands in terminals or systemd units.
  const actions = new ActionRunner(db, config, terminals)
  const previousRun = beginServerRun(db)
  const recovered = sessions.recoverInterrupted()
  const webhooks = new WebhookService(db, log, sessions, config.server.publicUrl, child('webhooks'))
  // Construct before the application whose routes deliver or dismiss held messages; it starts
  // with the other producers.
  const relay = new SessionRelay(db, sessions, events, log, child('relay'))
  // A session's requests and usage limits settle with its status, whoever answered and wherever.
  events.on('status', (update) => notifications.conversationStatus(update.conversationId, update.status))
  // Human decisions requested by autonomous sessions without blocking.
  // Project worktree progress invalidated at every turn completion.
  const worktreeStatus = new WorktreeStatusService(db, log, new WorktreeRemoteStatus(db, gitCredentials, config.paths), child('worktrees'))
  const decisions = new DecisionService(ctx, sessions, notifications, child('decisions'))
  const pullRequests = new PullRequestWatchService(db, log, sessions, gitCredentials, notifications, { events, logger: child('pull-requests') })
  const pullRequestInbox = new PullRequestInbox(db, gitCredentials)
  const pullRequestWork = new PullRequestWork(ctx, { pulls: pullRequestInbox, treesChanged: (projectId) => worktreeStatus.forget(projectId) })
  // Guided reviews of a conversation's changes or of a pull request, written by read-only sessions.
  const reviewGuides = new ReviewGuideService(ctx, { sessions, events, registry, log, notifications, pulls: pullRequestInbox, logger: child('review-guides') })
  // Sessions stopped by a usage limit: one notification, and a resume after the reset when the
  // account allows it.
  const usageLimits = new UsageLimitResumeService(db, log, sessions, notifications, child('usage-limits'))
  // Sessions the previous process cut mid-turn, resumed a few at a time or offered to their owner.
  const restartResumes = new RestartResumeService(db, log, sessions, events, instanceCapabilities(INSTANCE_PROFILE), previousRun, child('restart-resume'))
  // Cleaning work closes terminals and archives sessions; detected merges
  // propose cleanup in 'To decide'.
  const worktreeCleanup = new WorktreeCleanup(db, events, config.paths.data, worktreeStatus, terminals, (id) => sessions.dropCheckpoints(id))
  watchMergedCards(db, worktreeStatus)
  // GitHub issue-linked board reads repositories, publishes local changes,
  // and opens maintenance sessions triggered by issues or comments.
  const board = new BoardSync(ctx, gitCredentials, fetch, new BoardResponder(ctx, sessions, events, registry), child('board'))
  // Shared by the skills page and agents' skill proposals.
  const skills = createSkillLibrary(ctx, sessions)
  // Agents' offers to set up the user's browser; linking one lets the waiting conversations go on.
  const userBrowserOffers = new UserBrowserOffers(log, sessions, userBrowserLog)
  const news = new NewsService(db)
  // User- or agent-scheduled tasks executed in fresh sessions.
  const tasks = new TaskScheduler(ctx, sessions, events, registry, log, notifications, child('tasks'))
  // Session launches and cards requested by agents through MCP, built once everything they reach exists.
  const agentRequests = new AgentRequests(ctx, {
    sessions, registry, events, actions, encryptionKey, board, decisions, log, worktreeStatus, attachments, terminals,
    worktreeCleanup, pullRequests, reviewGuides, skills, notifications, userBrowserOffers, browsers, browserSignins, tasks,
    // Agents whose git command failed for want of a token ask for one from a card.
    gitAccess: new GitAccessRequests(log, sessions, gitCredentials, undefined, child('git-access')),
    // Agents offer features the person's profile left out, and turn one on when the person asks;
    // the news then fetches its feeds at once, as from its settings page.
    featureProposals: new FeatureProposals(db, log, INSTANCE_PROFILE, {
      settingsChanged: (userId) => notifications.settingsChanged(userId),
      newsOn: () => detach(news.refreshSubscribed(), 'news refresh'),
      setupReady: setupReadiness({ db, config, gitCredentials, push, userBrowsers }),
    }),
    // The welcome conversation's agent: cards, settings applied in the person's place, highlights.
    welcome: new WelcomeConversations(ctx, log, sessions, events, registry, INSTANCE_PROFILE),
    appearanceChanged: (userId) => userBrowsers.themeChanged(userId),
    logger: child('agent-requests'),
  })
  // Model benchmarks: fresh personal sessions measured from their journals.
  const benchmarkRunner = new BenchmarkRunner(ctx, sessions, events, registry, log, attachments, prices, child('benchmarks'))

  // Settings › Storage: measurements, rules on archived sessions, giving space back.
  const storage = new StorageService({
    db, sqlite, databasePath: config.paths.database, dataDir: config.paths.data, mediaDir: journalMediaStore.dir,
    media: journalMedia, notifications, deleteConversation: (id) => deleteConversation({ db, sessions, attachments, events }, id),
    // Desktop's server is started by the app, and a scratch server must not restart the
    // production unit: either way a conversion waits for the next launch.
    canRestart: INSTANCE_PROFILE !== 'desktop' && canRestartService(),
    logger: child('storage'),
  })

  // Otherwise uploads never sent would accumulate indefinitely.
  const orphans = await attachments.purgeOrphans()
  const orphanOutputs = await attachments.purgeOrphanOutputs()

  // Automation webhooks decide whether to run; the scheduler executes.
  const automations = new AutomationReceiver(ctx, encryptionKey, tasks, events, notifications, child('automations'))
  // Construct before the application exposing its rescheduling route, start with the rest.
  const scheduler = new Scheduler(child('scheduler'))

  const sandboxSupport = new ClaudeSandboxSupport(() => registry.adapter('claude').cli.executable())
  const quotas = new QuotaBoard(db, log)
  const services: Services = {
    config, logger, db, sqlite, lock, memoryScopes, journalMediaStore, log, events, journalMedia, opencodeProviders, opencodeModels, acpAgents, registry,
    sandboxSupport, quotas,
    machines: new MachinesService(db, encryptionKey, undefined, { actions, attachments, terminals, previews, log, sessions, events, registry, worktreeStatus, accounts, prices, sandboxSupport, config, quotas, webhooks }),
    secrets, gitCredentials, accounts, turnUsage, prices, attachments, push, presence, notifications, browsers, parakeet,
    userBrowsers, mcpOAuth, sessions, browserSignins, previews, mockups, terminals, actions, webhooks, relay,
    worktreeStatus, decisions, usageLimits, restartResumes, pullRequests, pullRequestInbox, pullRequestWork, reviewGuides, worktreeCleanup, board, skills, userBrowserOffers, news, tasks,
    agentRequests, benchmarkRunner, storage, automations, scheduler,
    background: new BackgroundJobs(child('background')), lifecycle: new LifecycleRegistry(child('lifecycle')),
  }
  const boot: BootReport = { heapReport, recovered, orphans, orphanOutputs }
  registerDaemonLifecycle(services, boot)
  return { services, boot }
}

/**
 * The daemon's services that run once started, in start order; they stop in reverse. A service
 * registered after another may use it while it starts and until it has stopped: the runners
 * (sessions, browsers, terminals) come before what gives them work, so every producer of work has
 * stopped before `stopAll` takes its snapshot of the CLIs, or one could start a CLI after it.
 *
 * Nothing here starts in a constructor: building the services leaves nothing running, and the
 * HTTP application's own services (`buildApp`, `app.lifecycle`) start after these.
 */
function registerDaemonLifecycle(services: Services, boot: BootReport): void {
  const {
    lifecycle, logger, db, events, config, attachments, notifications, previews, memoryScopes, terminals, sessions, browsers, parakeet, accounts, acpAgents, webhooks, scheduler,
    relay, agentRequests, tasks, benchmarkRunner, board, decisions, usageLimits, restartResumes, pullRequests, reviewGuides, prices, storage, background, log, quotas,
  } = services
  lifecycle
    // Last of the daemon's to stop, just before HTTP: previews answer until the sessions behind them have stopped.
    .add({ name: 'previews', stop: () => previews?.close() })
    // After every CLI and terminal: ends the commands they left running.
    .add({ name: 'memoryScopes', stop: () => memoryScopes.stop() })
    .add({ name: 'terminals', start: () => terminals.startFlushing(), stop: () => terminals.shutdown() })
    // Both local and linked editors use the limits reported through the last turn.
    .add({ name: 'quotas', start: () => quotas.start(), stop: () => quotas.stop() })
    // Stopped together: sessions slow to stop must not leave browsers to the deadline, their profiles unsaved.
    .together([
      { name: 'sessions', stop: () => sessions.stopAll() },
      // Its idle sweep, the tab titles watched browsers show, and the followed sites' visits.
      { name: 'browsers', start: () => browsers.startUpkeep(), stop: () => browsers.shutdown() },
      { name: 'parakeet', stop: () => parakeet.close() },
    ])
    // Ended through a signal or a restart, a sign-in still waiting (`grok login --device-auth`
    // ignores stdin) would outlive the daemon on Desktop or launchd, its half-made account home left.
    .add({ name: 'accountLogins', stop: () => accounts.closeAll() })
    // So would an agent started by a check.
    .add({ name: 'acpAgents', start: () => acpAgents.start(), stop: () => acpAgents.close() })
    // Every producer of new work, in the order `main.ts` started them before the registry. They
    // stop together, before the runners: each waits a moment for its pass in progress
    // (`PeriodicTask`), and one at a time those moments would add up against the deadline.
    .together([
      {
        name: 'webhooks',
        // Before listen, to miss nothing: every API task killed by restart must notify its caller.
        start: () => { webhooks.start(); webhooks.sessionEnded(boot.recovered) },
        // Before stopAll expires requests: statuses still identify in-flight work, and persisted
        // deliveries will send at next startup.
        stop: () => { webhooks.shutdownFlush(); return webhooks.stop() },
      },
      {
        name: 'scheduler',
        start: () => {
          registerMaintenanceJobs(scheduler, { db, events, attachments, log: logger.child({ subsystem: 'maintenance' }), config, storage, notifications })
          scheduler.start()
        },
        stop: () => scheduler.stop(),
      },
      // After `recoverInterrupted` (createServices): statuses choosing steering versus restart
      // must describe this process's runners rather than the previous process's.
      running('relay', relay),
      running('agentRequests', agentRequests),
      // Also after `recoverInterrupted`: restart-interrupted runs must show 'interrupted' instead
      // of 'running' until their maximum duration.
      running('tasks', tasks),
      running('benchmarks', benchmarkRunner),
      running('board', board),
      running('decisions', decisions),
      running('usageLimits', usageLimits),
      // Decides on what `recoverInterrupted` and the previous stop noted.
      running('restartResumes', restartResumes),
      running('pullRequests', pullRequests),
      running('reviewGuides', reviewGuides),
      running('prices', prices),
      // Its calm-moment watcher would take the sessions stopping for idleness and restart; it also
      // moves journal images in the background, from a minute after startup.
      running('storage', storage),
      // What `main.ts` starts once listening; stopped with the rest, between two batches.
      background,
      // Fork copies in progress, stopped between two slices while the server still answers: their
      // requests are told, and what they wrote is removed before the database closes.
      { name: 'journalCopies', stop: () => log.stopCopies() },
    ])
}

/** A service with its own `start` and `stop`, under the name its shutdown step logs. */
function running(name: string, service: { start(): void; stop(): Promise<void> | void }): Lifecycle {
  return { name, start: () => service.start(), stop: () => service.stop() }
}

/**
 * Starts the daemon's services, then the HTTP application's (where its `onReady` hooks ran them).
 * Before `listen`, so nothing a client asks for meets a service that has not started.
 */
export function startServices(services: Services, boot: BootReport, app: FastifyInstance): void {
  const { lifecycle } = services
  const bootLog = services.logger.child({ subsystem: 'boot' })
  if (boot.orphans > 0) bootLog.info({ orphans: boot.orphans }, 'orphan attachments removed')
  if (boot.orphanOutputs > 0) bootLog.info({ outputs: boot.orphanOutputs }, 'orphan conversation outputs folders removed')
  if (boot.recovered.length > 0) {
    bootLog.info({ recovered: boot.recovered.length }, 'conversations marked interrupted after the restart')
  }
  lifecycle.start()
  app.lifecycle.start()
}

/**
 * The ordered stop: the daemon's services in reverse, then the HTTP application's in reverse, the
 * server first (it answers while the turns stop, as it always has: card:200 may move it ahead),
 * then the database and the lock. Each step on its own: one that throws used to skip the rest,
 * leaving CLIs unstopped and the database open. Returns the steps that failed, already logged.
 */
export async function stopServices(services: Services, app: FastifyInstance): Promise<string[]> {
  const { lifecycle, sqlite, lock } = services
  const failed = await lifecycle.stop()
  await app.lifecycle.stop(failed)
  await stopStep(services.logger.child({ subsystem: 'lifecycle' }), failed, 'database', () => sqlite.close())
  lock.release()
  return failed
}

import { PreviewService } from './previews/service.js'
import { UserBrowserOffers } from './user-browser/offers.js'
import { createUserBrowserHub } from './user-browser/service.js'
import { BrowserManager, browserOutputRoot } from './browser/manager.js'
import { handToolsToWarmSessions } from './browser/agent-access.js'
import { BrowserSigninRequests } from './browser/signin-requests.js'
import { GitAccessRequests } from './git-credentials/access-requests.js'
import { familyWantedAnywhere } from './agents/agent-tools.js'
import { mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { removeMaterializedSystemSkills } from './agents/antigravity/system-skills.js'
import { openDatabase, projects } from '@sillage/db'
import { createAgentRegistry } from './agents/registry.js'
import { installFaultPolicy } from './detach.js'
import { purgeIdempotencyKeys } from './auth/api-tokens.js'
import { WebhookService } from './webhooks/service.js'
import { purgeExpiredSessions } from './auth/sessions.js'
import { loadConfig } from './config.js'
import { AttachmentStore } from './attachments/store.js'
import { ActionRunner } from './actions/actions.js'
import { AutomationReceiver } from './automations/receiver.js'
import { BoardSync } from './board/board-sync.js'
import { BoardResponder } from './board/responder.js'
import { EventLog } from './events/event-log.js'
import { JournalMedia } from './events/journal-media.js'
import { JournalMediaMaintenance } from './events/journal-media-maintenance.js'
import { runPendingCompaction } from './storage/compaction.js'
import { StorageService } from './storage/service.js'
import { deleteConversation } from './conversations/delete.js'
import { buildApp, createSkillLibrary } from './http/app.js'
import { announceToLauncher, openDesktopSession, scrubLauncherEnv } from './instance/desktop.js'
import { INSTANCE_PROFILE } from './instance/profile.js'
import { WelcomeConversations } from './welcome/cards.js'
import { FeatureProposals } from './features/proposals.js'
import { setupReadiness } from './features/setup.js'
import { NewsService } from './news/service.js'
import { canRestartService } from './restart.js'
import { acquireInstanceLock } from './instance/lock.js'
import { onShutdownRequest, requestShutdown } from './instance/shutdown.js'
import { CURRENT_VERSION } from './update/version.js'
import { migrationsFolder, runPendingMigrations } from './migrations.js'
import { PushService } from './push/push-service.js'
import { Notifications } from './notifications/dispatcher.js'
import { DecisionService } from './decisions/service.js'
import { UsageLimitResumeService } from './usage-limits/resume-service.js'
import { registerMaintenanceJobs } from './scheduler/jobs.js'
import { Scheduler } from './scheduler/scheduler.js'
import { TaskScheduler } from './scheduler/task-scheduler.js'
import { BenchmarkRunner } from './benchmarks/runner.js'
import { TurnUsageRecorder } from './consumption/recorder.js'
import { PriceCatalog } from './pricing/catalog.js'
import { backfillProgressUpdates } from './events/progress-update-backfill.js'
import { backfillExcerpts } from './conversations/excerpt.js'
import { AgentRequests } from './sessions/agent-requests.js'
import { SessionRelay } from './sessions/session-relay.js'
import { GitCredentialStore } from './git-credentials/store.js'
import { installCredentialLauncher } from './git-credential/helper.js'
import { upgradeCredentialHelpers } from './git-credential/migrate.js'
import { ClaudeAccountStore } from './claude-accounts/store.js'
import { ClaudeLoginService } from './claude-accounts/login.js'
import { CodexAccountHomes } from './codex-accounts/homes.js'
import { CodexLoginService } from './codex-accounts/login.js'
import { CodexAccountStore } from './codex-accounts/store.js'
import { GrokAccountHomes } from './grok-accounts/homes.js'
import { AntigravityAccountHomes, userAntigravityHome } from './antigravity-accounts/homes.js'
import { GrokLoginService } from './grok-accounts/login.js'
import { AntigravityLoginService } from './antigravity-accounts/login.js'
import { GrokAccountStore } from './grok-accounts/store.js'
import { AntigravityAccountStore } from './antigravity-accounts/store.js'
import { CopilotAccountHomes } from './copilot-accounts/homes.js'
import { CopilotLoginService } from './copilot-accounts/login.js'
import { CopilotAccountStore } from './copilot-accounts/store.js'
import { McpOAuthService } from './mcp-oauth/service.js'
import { loadOrCreateKey } from './secrets/cipher.js'
import { SecretStore } from './secrets/store.js'
import { SessionManager, type StatusBroadcast } from './sessions/session-manager.js'
import { TerminalManager } from './terminals/terminal-manager.js'
import { notifyTerminalBells } from './terminals/bell-notifier.js'
import { backfillCommandPaths } from './worktrees/backfill.js'
import { migrateCardReferenceSyntax } from './board/card-reference-syntax.js'
import { WorktreeCleanup } from './worktrees/cleanup.js'
import { watchMergedCards } from './worktrees/merged-cards.js'
import { WorktreeStatusService } from './worktrees/status-service.js'
import { WorktreeRemoteStatus } from './worktrees/remote-status.js'
import { detach } from './detach.js'
import { ServerHeap, takeHeapReport, watchHeap } from './instance/heap.js'
import { detectChannel } from './update/channel.js'
import { conversationOutputsRoot, migrateLegacyOutputsRoot } from './conversations/outputs.js'
import { MockupStore, mockupsRoot } from './mockups/store.js'

/** Below the Desktop launcher's 15 s grace and systemd's TimeoutStopSec, so the process ends on its own terms. */
const SHUTDOWN_DEADLINE_MS = 12_000

async function main(): Promise<void> {
  // Installed first so a rejection during boot is logged too. Until the services exist, a fatal
  // error has nothing to stop: the process just exits.
  let stopForFault: (() => Promise<void>) | null = null
  installFaultPolicy({ onFatal: () => stopForFault?.() ?? Promise.resolve() })

  const config = loadConfig()
  if (INSTANCE_PROFILE === 'desktop') scrubLauncherEnv()
  for (const dir of [config.paths.attachments, config.paths.worktrees, config.paths.logs]) {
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
  migrateLegacyOutputsRoot(config.paths.data, (message, details) =>
    process.stderr.write(`${JSON.stringify({ level: 40, time: Date.now(), msg: message, ...details })}\n`))
  mkdirSync(conversationOutputsRoot(config.paths.data), { recursive: true })
  // A conversion to incremental vacuum planned in Settings › Storage copies the database now,
  // while nothing has it open.
  runPendingCompaction(config.paths.database, config.paths.data, (message, details) =>
    process.stderr.write(`${JSON.stringify({ level: 30, time: Date.now(), msg: message, ...details })}\n`))
  const { db, sqlite } = openDatabase(config.paths.database)
  runPendingMigrations(db, migrationsFolder())
  backfillCommandPaths(db)
  migrateCardReferenceSyntax(db)
  await purgeExpiredSessions(db)
  purgeIdempotencyKeys(db)

  // Journal images live as files beside the database, referenced by content hash.
  const journalMediaStore = new JournalMedia(join(config.paths.data, 'journal-media'))
  const log = new EventLog(db, journalMediaStore)
  const journalMedia = new JournalMediaMaintenance(db, journalMediaStore)
  // Shared by session managers and routes: adapters own catalog and quota caches,
  // which must exist only once.
  const registry = createAgentRegistry(config)
  // Keys live beside databases rather than inside them, so copying databases alone
  // does not reveal their secrets.
  const encryptionKey = loadOrCreateKey(config.paths.data)
  const secrets = new SecretStore(db, encryptionKey)
  const gitCredentials = new GitCredentialStore(db, encryptionKey)
  // Second Claude logins once kept here for usage gauges are unused now that the account
  // token reads usage itself: remove their credentials rather than leave refresh tokens behind.
  rmSync(config.paths.claudeAccounts, { recursive: true, force: true })
  const claudeAccounts = new ClaudeAccountStore(db, encryptionKey)
  // Guided login drives the CLI resolved identically to conversations.
  const claudeLogin = new ClaudeLoginService(claudeAccounts, () => registry.adapter('claude').cli.executable())
  const codexAccounts = { store: new CodexAccountStore(db), homes: new CodexAccountHomes(config.paths.codexAccounts) }
  // Codex account login starts the CLI app-server using conversation resolution:
  // Sillage-managed binaries take precedence over PATH binaries.
  const codexLogin = new CodexLoginService(codexAccounts.homes, codexAccounts.store, () => registry.adapter('codex').cli.executable())
  const grokAccounts = { store: new GrokAccountStore(db), homes: new GrokAccountHomes(config.paths.grokAccounts) }
  const antigravityStore = new AntigravityAccountStore(db)
  const antigravityAccounts = { store: antigravityStore, homes: new AntigravityAccountHomes(config.paths.antigravityAccounts, (id) => antigravityStore.ownerOf(id)) }
  const grokLogin = new GrokLoginService(grokAccounts.homes, grokAccounts.store, () => registry.adapter('grok').cli.executable())
  const copilotAccounts = { store: new CopilotAccountStore(db), homes: new CopilotAccountHomes(config.paths.copilotAccounts) }
  const copilotLogin = new CopilotLoginService(copilotAccounts.homes, copilotAccounts.store, () => registry.adapter('copilot').cli.executable())
  // What each turn consumed, and the public prices the dashboard applies to it.
  const turnUsage = new TurnUsageRecorder(db, undefined, { accounts: config.paths.antigravityAccounts, user: userAntigravityHome() })
  const prices = new PriceCatalog(db)
  const sessions = new SessionManager(db, log, config, registry, secrets, claudeAccounts, codexAccounts, grokAccounts, antigravityAccounts, copilotAccounts, turnUsage, prices)
  claudeLogin.onHostSignedIn(() => sessions.releaseHostRunners('claude'))
  codexLogin.onHostSignedIn(() => sessions.releaseHostRunners('codex'))
  grokLogin.onHostSignedIn(() => sessions.releaseHostRunners('grok'))
  copilotLogin.onHostSignedIn(() => sessions.releaseHostRunners('copilot'))
  // Agent browsers (tool family `browser`): launched on the agent's first use, closed when idle.
  const browsers = new BrowserManager(db, config)
  detach(browsers.recover(), 'browser recovery')
  sessions.setBrowsers(browsers)
  // The MCP server installs by itself once a project or the instance turns the family on, and
  // running sessions that started without it get it as soon as it is there (card #234).
  browsers.familyWanted = () => familyWantedAnywhere(db, config, 'browser')
  browsers.onToolsReady(() => handToolsToWarmSessions(db, config, browsers, sessions))
  // Agents asking the user to sign in to a site, answered from a card in the conversation.
  browsers.signins = new BrowserSigninRequests(log, sessions, browsers)
  // The user's own browsers (tool family `userBrowser`), driven through the Sillage extension.
  const userBrowsers = createUserBrowserHub(db, config)
  sessions.setUserBrowsers(userBrowsers)
  // Sign-ins to OAuth MCP servers, encrypted with the secrets key; sessions reach them through its relay.
  const mcpOAuth = new McpOAuthService(db, encryptionKey, secrets)
  sessions.setMcpOAuth(mcpOAuth)
  sessions.setGitCredentials(gitCredentials)
  // Dev-server previews on their own loopback listener (Server only; Desktop opens ports directly).
  const previews = INSTANCE_PROFILE === 'desktop' ? null : new PreviewService(db, config)
  const antigravityLogin = new AntigravityLoginService(antigravityAccounts.homes, antigravityAccounts.store, () => registry.adapter('antigravity').cli.executable(), (id) => sessions.stopAntigravityAccount(id))
  const attachments = new AttachmentStore(db, config.paths.attachments, conversationOutputsRoot(config.paths.data), mockupsRoot(config.paths.data), browserOutputRoot(config.paths.data))
  const mockups = new MockupStore(db, config.paths.data)
  log.subscribeAll((entry) => mockups.observe(entry))
  const terminals = new TerminalManager(config)
  // Project buttons execute commands in terminals or systemd units.
  const actions = new ActionRunner(db, config, terminals)
  const recovered = sessions.recoverInterrupted()
  const webhooks = new WebhookService(db, log, sessions, config.server.publicUrl)
  // Construct before the application whose routes deliver or dismiss held messages,
  // but start afterward because the logger does not exist earlier.
  const relay = new SessionRelay(db, sessions, log)
  const push = new PushService(db, config.paths.data, config.server.publicUrl)
  // Toast on visible-app devices; system notifications elsewhere; every one kept in the history.
  const notifications = new Notifications(db, push, attachments)
  // A terminal's bell while nobody watches it.
  terminals.onBell(notifyTerminalBells({ db, config }, notifications))
  // A session's requests and usage limits settle with its status, whoever answered and wherever.
  sessions.statusBus.on('status', (update: StatusBroadcast) => notifications.conversationStatus(update.conversationId, update.status))
  // Human decisions requested by autonomous sessions without blocking.
  // Project worktree progress invalidated at every turn completion.
  const worktreeStatus = new WorktreeStatusService(db, log, new WorktreeRemoteStatus(db, gitCredentials, config.paths))
  const decisions = new DecisionService({ db, config }, sessions, notifications)
  // Sessions stopped by a usage limit: one notification, and a resume after the reset when the
  // account allows it.
  const usageLimits = new UsageLimitResumeService(db, log, sessions, notifications)
  // Cleaning work closes terminals and archives sessions; detected merges
  // propose cleanup in 'To decide'.
  const worktreeCleanup = new WorktreeCleanup(db, config.paths.data, worktreeStatus, terminals, (id) => sessions.dropCheckpoints(id))
  watchMergedCards(db, worktreeStatus)
  // GitHub issue-linked board reads repositories, publishes local changes,
  // and opens maintenance sessions triggered by issues or comments.
  const board = new BoardSync({ db, config }, gitCredentials, fetch, new BoardResponder({ db, config }, sessions, registry))
  // Session launches and cards requested by agents through MCP.
  // Shared by the skills page and agents' skill proposals.
  const skills = createSkillLibrary({ db, config }, sessions)
  const agentRequests = new AgentRequests({ db, config }, sessions, registry, actions, encryptionKey, board, decisions, log, worktreeStatus, attachments, terminals, worktreeCleanup, skills, notifications)
  // Agents' offers to set up the user's browser; linking one lets the waiting conversations go on.
  const userBrowserOffers = new UserBrowserOffers(log, sessions)
  agentRequests.setUserBrowserOffers(userBrowserOffers)
  agentRequests.setBrowsers(browsers)
  // Agents whose git command failed for want of a token ask for one from a card.
  agentRequests.setGitAccess(new GitAccessRequests(log, sessions, gitCredentials))
  // Agents offer features the person's profile left out, and turn one on when the person asks;
  // the news then fetches its feeds at once, as from its settings page.
  const news = new NewsService(db)
  agentRequests.setFeatureProposals(new FeatureProposals(db, log, INSTANCE_PROFILE, {
    settingsChanged: (userId) => notifications.settingsChanged(userId),
    newsOn: () => detach(news.refreshSubscribed(), 'news refresh'),
    setupReady: setupReadiness({ db, config, gitCredentials, push, userBrowsers }),
  }))
  // The welcome conversation's agent: cards, settings applied in the person's place, highlights.
  agentRequests.setWelcome(new WelcomeConversations({ db, config }, log, sessions, registry, INSTANCE_PROFILE), (userId) => userBrowsers.themeChanged(userId))
  // Followed sites of browser profiles: scheduled visits, and a notification when one signs out.
  browsers.sites.setNotifications(notifications)
  browsers.sites.start()
  userBrowsers.onLinked = (userId, label) => {
    userBrowserOffers.linked(userId, label).catch((err: unknown) => process.stderr.write(`[user-browser] offers not resumed: ${String(err)}\n`))
  }
  // User- or agent-scheduled tasks executed in fresh sessions.
  const tasks = new TaskScheduler({ db, config }, sessions, registry, log, notifications)
  agentRequests.setTaskScheduler(tasks)
  // Model benchmarks: fresh personal sessions measured from their journals.
  const benchmarkRunner = new BenchmarkRunner({ db, config }, sessions, registry, log, attachments, prices)

  // Settings › Storage: measurements, rules on archived sessions, giving space back.
  const storage = new StorageService({
    db, sqlite, databasePath: config.paths.database, dataDir: config.paths.data, mediaDir: journalMediaStore.dir,
    media: journalMedia, notifications, deleteConversation: (id) => deleteConversation(db, sessions, attachments, id),
    // Desktop's server is started by the app, and a scratch server must not restart the
    // production unit: either way a conversion waits for the next launch.
    canRestart: INSTANCE_PROFILE !== 'desktop' && canRestartService(),
  })

  // Otherwise uploads never sent would accumulate indefinitely.
  const orphans = await attachments.purgeOrphans()
  const orphanOutputs = await attachments.purgeOrphanOutputs()

  // Automation webhooks decide whether to run; the scheduler executes.
  const automations = new AutomationReceiver({ db, config }, encryptionKey, tasks, notifications)
  // Construct before the application exposing its rescheduling route,
  // but start after the logger exists.
  const scheduler = new Scheduler()
  const app = await buildApp(
    { db, config },
    log,
    sessions,
    registry,
    attachments,
    terminals,
    push,
    secrets,
    gitCredentials,
    claudeAccounts,
    claudeLogin,
    codexAccounts,
    codexLogin,
    grokAccounts,
    antigravityAccounts,
    grokLogin,
    antigravityLogin,
    copilotAccounts,
    copilotLogin,
    webhooks,
    scheduler,
    relay,
    tasks,
    actions,
    automations,
    board,
    notifications,
    decisions,
    worktreeStatus,
    worktreeCleanup,
    benchmarkRunner,
    prices,
    turnUsage,
    browsers,
    previews,
    skills,
    storage,
    mcpOAuth,
    { hub: userBrowsers, offers: userBrowserOffers },
    news,
  )
  push.setLogger(app.log)
  automations.setLogger(app.log)
  if (orphans > 0) app.log.info({ orphans }, 'pieces jointes orphelines supprimees')
  if (orphanOutputs > 0) app.log.info({ outputs: orphanOutputs }, 'orphan conversation outputs folders removed')
  if (recovered.length > 0) {
    app.log.info({ recovered: recovered.length }, 'conversations marquees interrompues apres redemarrage')
  }
  // After buildApp for logging, before listen to miss nothing:
  // every API task killed by restart must notify its caller.
  webhooks.start()
  webhooks.sessionEnded(recovered)

  registerMaintenanceJobs(scheduler, { db, attachments, log: app.log, config, storage, notifications })
  scheduler.start(app.log)
  // After `recoverInterrupted`: statuses choosing steering versus restart
  // must describe this process's runners rather than the previous process's.
  relay.start(app.log)
  agentRequests.start(app.log)
  // Also after `recoverInterrupted`: restart-interrupted runs must show
  // 'interrupted' instead of 'running' until their maximum duration.
  tasks.start(app.log)
  benchmarkRunner.start(app.log)
  board.start(app.log)
  decisions.start(app.log)
  usageLimits.start(app.log)
  prices.start()
  // Journals written before images moved out still carry them: move them in the background, a
  // minute after startup so the move never competes with reconnecting tabs.
  storage.start(app.log)
  setTimeout(() => { void storage.moveImages().catch((err: unknown) => app.log.warn({ err }, 'journal image move failed')) }, 60_000).unref()

  // Before card #127, catalog probes opened their sessions in the home folder, where Antigravity
  // left its system skills. Before listening: no Antigravity session can be running there yet.
  try { removeMaterializedSystemSkills(homedir()) } catch (err) { app.log.warn({ err }, 'Antigravity system skills cleanup failed') }
  await app.listen({ host: config.server.host, port: config.server.port })
  // A busy preview port must not keep Sillage down: previews answer nothing, and the log says why.
  if (previews) {
    await previews.listen().then(
      () => app.log.info({ port: previews.listenerPort }, 'preview listener ready'),
      (err: unknown) => app.log.warn({ err, port: previews.listenerPort }, 'preview listener unavailable'),
    )
  }
  if (heapReport) app.log.warn(heapReport, 'the previous server process ran out of JavaScript memory')
  void new ServerHeap(db, detectChannel()).started(heapReport, notifications).catch((err: unknown) => app.log.warn({ err }, 'server memory notice failed'))
  // After listening: reading years of journals must not delay the first page.
  void turnUsage.importHistory().catch((err: unknown) => app.log.warn({ err }, 'Turn usage history import failed'))
  // Once, for conversations journaled before rows kept an excerpt: one grouped read of the message index.
  try {
    const excerpts = backfillExcerpts(db)
    if (excerpts) app.log.info({ excerpts }, 'Session excerpts backfilled')
  } catch (err) {
    app.log.warn({ err }, 'Session excerpt backfill failed')
  }

  // Same reason: in the background, one conversation at a time.
  void backfillProgressUpdates(db)
    .then((messages) => { if (messages) app.log.info({ messages }, 'Claude progress updates moved out of reasoning') })
    .catch((err: unknown) => app.log.warn({ err }, 'Claude progress update backfill failed'))

  // Desktop waits for this announcement before opening windows: servers already
  // respond and user sessions are ready for cookies.
  if (INSTANCE_PROFILE === 'desktop') {
    const address = app.server.address()
    const port = typeof address === 'object' && address ? address.port : config.server.port
    announceToLauncher(port, await openDesktopSession(db), Boolean(app.remoteAccess?.allowed()))
    // After the announcement: the Tailscale CLI may take seconds, and the window must not wait.
    const listening = app.remoteAccess?.listening(port)
    if (listening) detach(listening, 'remote access announcement')
  }

  // Git helper launchers describe this process's Node and release. Rewrite every
  // startup to follow upgrades without changing cloned repositories.
  // Then migrate older clones to launchers. After listen, without awaiting:
  // one git process per project must not delay server opening.
  try {
    installCredentialLauncher(config.paths)
    const workspaces = db.select({ path: projects.workspacePath }).from(projects).all().map((row) => row.path)
    upgradeCredentialHelpers(workspaces, config.paths)
      .then((upgraded) => {
        if (upgraded.length > 0) app.log.info({ repos: upgraded }, 'git helper of cloned repositories updated')
      })
      .catch((err: unknown) => app.log.warn({ err }, 'could not update the git helper of repositories'))
  } catch (err) {
    // Incomplete installations without `.mjs` still serve without helpers.
    app.log.warn({ err }, 'git helper launcher not installed')
  }

  // Shutdown requests may overlap (signals followed by desktop closing stdin):
  // the second must not close resources already closed by the first.
  let stopping = false
  const shutdown = async (signal: string, code = 0) => {
    if (stopping) return
    stopping = true
    app.log.info({ signal }, 'shutting down')
    // A step that hangs (a client socket that never closes, a CLI that ignores its signal) must
    // not keep the process alive until systemd kills it: the Desktop launcher gives it 15 s.
    setTimeout(() => {
      console.error('sillage: shutdown did not finish in time, exiting')
      process.exit(code || 1)
    }, SHUTDOWN_DEADLINE_MS).unref()
    // Each step on its own: one that throws used to skip the rest, leaving CLIs unstopped and
    // the database open.
    const step = async (name: string, run: () => unknown) => {
      try {
        await run()
      } catch (err) {
        app.log.error({ err, step: name }, 'shutdown step failed')
      }
    }
    // Before stopAll expires requests: statuses still identify in-flight work,
    // and persisted deliveries will send at next startup.
    await step('webhooks', () => { webhooks.shutdownFlush(); webhooks.stop() })
    // Every producer of new work stops before the runners do, or it could start a CLI after the
    // snapshot `stopAll` takes. `stopAll` itself refuses any new runner from then on.
    for (const [name, service] of [['scheduler', scheduler], ['relay', relay], ['agentRequests', agentRequests], ['tasks', tasks],
      ['board', board], ['decisions', decisions], ['benchmarks', benchmarkRunner], ['usageLimits', usageLimits],
      // Storage's calm-moment watcher would take the sessions stopping below for idleness and restart.
      ['storage', storage], ['prices', prices]] as const) {
      await step(name, () => service.stop())
    }
    // Ended through a signal or a restart, a sign-in still waiting (`grok login --device-auth`
    // ignores stdin) would outlive the daemon on Desktop or launchd, its half-made account home left.
    for (const [name, login] of [['claudeLogin', claudeLogin], ['codexLogin', codexLogin], ['grokLogin', grokLogin],
      ['antigravityLogin', antigravityLogin], ['copilotLogin', copilotLogin]] as const) {
      await step(name, () => login.closeAll())
    }
    // Together: sessions slow to stop must not leave browsers to the deadline, their profiles unsaved.
    await Promise.all([step('sessions', () => sessions.stopAll()), step('browsers', () => browsers.shutdown())])
    await step('terminals', () => terminals.shutdown())
    await step('previews', () => previews?.close())
    await step('http', () => app.close())
    await step('database', () => sqlite.close())
    lock.release()
    process.exit(code)
  }
  stopForFault = () => shutdown('uncaughtException', 1)
  // Signals, the launcher and restarts without systemd all come through here (instance/shutdown.ts).
  onShutdownRequest(shutdown)
  process.on('SIGINT', () => detach(requestShutdown('SIGINT'), 'shutdown'))
  process.on('SIGTERM', () => detach(requestShutdown('SIGTERM'), 'shutdown'))
  // Desktop requests shutdown by closing stdin: Windows has no appropriate signal,
  // and killing servers would orphan session CLIs.
  // Stdin also closes on unexpected app death, taking the server with it.
  if (INSTANCE_PROFILE === 'desktop') {
    process.stdin.on('end', () => detach(requestShutdown('launcher'), 'shutdown'))
    process.stdin.resume()
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})

import { homedir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { projects } from '@sillage/db'
import { removeMaterializedSystemSkills } from './agents/antigravity/system-skills.js'
import { createServices, startServices, stopServices } from './composition.js'
import { detach, installFaultPolicy } from './detach.js'
import { effectiveSettings, loadConfig } from './config.js'
import { backfillProgressUpdates } from './events/progress-update-backfill.js'
import { backfillExcerpts } from './conversations/excerpt.js'
import { buildApp } from './http/app.js'
import { createRootLogger, installProcessLogger } from './logging/logger.js'
import { announceToLauncher, openDesktopSession, scrubLauncherEnv } from './instance/desktop.js'
import { INSTANCE_PROFILE } from './instance/profile.js'
import { onShutdownRequest, requestShutdown } from './instance/shutdown.js'
import { installCredentialLauncher } from './git-credential/helper.js'
import { upgradeCredentialHelpers } from './git-credential/migrate.js'
import { markOrderlyStop } from './restart-resume/cuts.js'
import { ServerHeap } from './instance/heap.js'
import { detectChannel } from './update/channel.js'

/** Below the Desktop launcher's 15 s grace and systemd's TimeoutStopSec, so the process ends on its own terms. */
const SHUTDOWN_DEADLINE_MS = 12_000
const FAULT = 'uncaughtException'

async function main(): Promise<void> {
  // Installed first so a rejection during boot is logged too. Until the services exist, a fatal
  // error has nothing to stop: the process just exits.
  let stopForFault: (() => Promise<void>) | null = null
  installFaultPolicy({ onFatal: () => stopForFault?.() ?? Promise.resolve() })

  const config = loadConfig()
  // An unknown log level stopped the server when Fastify built its logger: it still does, before
  // anything is built, and says which variable.
  const fatal = config.envIssues.find((issue) => issue.fatal)
  if (fatal) throw new Error(`${fatal.variable}=${fatal.value}: ${fatal.problem}`)
  // Before anything else, so every part of the daemon, `detach` included, logs through it.
  const logger = createRootLogger({ level: config.env.logLevel, pretty: !config.env.production })
  installProcessLogger(logger)
  const log = logger.child({ subsystem: 'daemon' })
  log.info(effectiveSettings(config), 'starting')
  for (const { variable, value, problem } of config.envIssues) log.warn({ variable, value }, problem)
  // After `loadConfig` read them into `config.env`, and the profile read at import.
  if (INSTANCE_PROFILE === 'desktop') scrubLauncherEnv()
  // Lock, migrations and every service, in dependency order (composition.ts).
  const { services, boot } = await createServices(config, logger)
  const { db, previews, notifications, turnUsage, background } = services
  const app = await buildApp(services)
  // The daemon's services then the HTTP application's (composition.ts), before listening so no
  // request meets a stopped service.
  startServices(services, boot, app)

  // Before card #127, catalog probes opened their sessions in the home folder, where Antigravity
  // left its system skills. Before listening: no Antigravity session can be running there yet.
  try { removeMaterializedSystemSkills(homedir()) } catch (err) { log.warn({ err }, 'Antigravity system skills cleanup failed') }
  await app.listen({ host: config.server.host, port: config.server.port })
  // A busy preview port must not keep Sillage down: previews answer nothing, and the log says why.
  if (previews) {
    await previews.listen().then(
      () => log.info({ port: previews.listenerPort }, 'preview listener ready'),
      (err: unknown) => log.warn({ err, port: previews.listenerPort }, 'preview listener unavailable'),
    )
  }
  if (boot.heapReport) log.warn(boot.heapReport, 'the previous server process ran out of JavaScript memory')
  void new ServerHeap(db, detectChannel()).started(boot.heapReport, notifications).catch((err: unknown) => log.warn({ err }, 'server memory notice failed'))
  // After listening: reading years of journals must not delay the first page. Like the backfill
  // below, it stops between two conversations at shutdown and resumes at the next start.
  background.run((signal) => turnUsage.importHistory(signal).catch((err: unknown) => log.warn({ err }, 'Turn usage history import failed')))
  // Once, for conversations journaled before rows kept an excerpt: one grouped read of the message index.
  try {
    const excerpts = backfillExcerpts(db)
    if (excerpts) log.info({ excerpts }, 'Session excerpts backfilled')
  } catch (err) {
    log.warn({ err }, 'Session excerpt backfill failed')
  }

  // Same reason: in the background, one conversation at a time.
  background.run((signal) => backfillProgressUpdates(db, signal)
    .then((messages) => { if (messages) log.info({ messages }, 'Claude progress updates moved out of reasoning') })
    .catch((err: unknown) => log.warn({ err }, 'Claude progress update backfill failed')))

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
        if (upgraded.length > 0) log.info({ repos: upgraded }, 'git helper of cloned repositories updated')
      })
      .catch((err: unknown) => log.warn({ err }, 'could not update the git helper of repositories'))
  } catch (err) {
    // Incomplete installations without `.mjs` still serve without helpers.
    log.warn({ err }, 'git helper launcher not installed')
  }

  // Shutdown requests may overlap (signals followed by desktop closing stdin):
  // the second must not close resources already closed by the first.
  let stopping = false
  const shutdown = async (signal: string, code = 0) => {
    if (stopping) return
    stopping = true
    log.info({ signal }, 'shutting down')
    // A fault's exit stays a crash for the next start, which then resumes sessions more carefully.
    // The code does not tell them apart: a restart asked from the interface exits with 1.
    if (signal !== FAULT) {
      try { markOrderlyStop(db) } catch (err) { log.warn({ err }, 'orderly stop not recorded') }
    }
    // A step that hangs (a client socket that never closes, a CLI that ignores its signal) must
    // not keep the process alive until systemd kills it: the Desktop launcher gives it 15 s.
    // pino writes what it holds as the process exits. The steps still stopping are what held it.
    setTimeout(async () => {
      log.error({ unfinished: [...services.lifecycle.unfinished(), ...app.lifecycle.unfinished()] }, 'shutdown did not finish in time, exiting')
      // Outside the unit's cgroup, the sessions' commands would outlive it. A moment, no more: the
      // next start ends whatever is left.
      await Promise.race([services.memoryScopes.stop(), delay(1000)]).catch(() => undefined)
      process.exit(code || 1)
    }, SHUTDOWN_DEADLINE_MS).unref()
    // Producers of work, then runners and browsers, then HTTP and what only it used, the database
    // and the lock (composition.ts).
    await stopServices(services, app)
    process.exit(code)
  }
  stopForFault = () => shutdown(FAULT, 1)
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

// Plain stderr: a boot failure (an invalid configuration, the instance lock held) may come before
// the logger exists, and the exit right after must not depend on it.
main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})

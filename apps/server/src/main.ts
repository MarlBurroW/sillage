import { homedir } from 'node:os'
import { projects } from '@sillage/db'
import { removeMaterializedSystemSkills } from './agents/antigravity/system-skills.js'
import { createServices, startServices, stopServices } from './composition.js'
import { detach, installFaultPolicy } from './detach.js'
import { loadConfig } from './config.js'
import { backfillProgressUpdates } from './events/progress-update-backfill.js'
import { backfillExcerpts } from './conversations/excerpt.js'
import { buildApp } from './http/app.js'
import { announceToLauncher, openDesktopSession, scrubLauncherEnv } from './instance/desktop.js'
import { INSTANCE_PROFILE } from './instance/profile.js'
import { onShutdownRequest, requestShutdown } from './instance/shutdown.js'
import { installCredentialLauncher } from './git-credential/helper.js'
import { upgradeCredentialHelpers } from './git-credential/migrate.js'
import { ServerHeap } from './instance/heap.js'
import { detectChannel } from './update/channel.js'

/** Below the Desktop launcher's 15 s grace and systemd's TimeoutStopSec, so the process ends on its own terms. */
const SHUTDOWN_DEADLINE_MS = 12_000

async function main(): Promise<void> {
  // Installed first so a rejection during boot is logged too. Until the services exist, a fatal
  // error has nothing to stop: the process just exits.
  let stopForFault: (() => Promise<void>) | null = null
  installFaultPolicy({ onFatal: () => stopForFault?.() ?? Promise.resolve() })

  const config = loadConfig()
  if (INSTANCE_PROFILE === 'desktop') scrubLauncherEnv()
  // Lock, migrations and every service, in dependency order (composition.ts).
  const { services, boot } = await createServices(config)
  const { db, previews, notifications, turnUsage, background } = services
  const app = await buildApp(services)
  // What waited for the logger, the daemon's then the HTTP application's (composition.ts),
  // before listening so no request meets a stopped service.
  startServices(services, boot, app)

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
  if (boot.heapReport) app.log.warn(boot.heapReport, 'the previous server process ran out of JavaScript memory')
  void new ServerHeap(db, detectChannel()).started(boot.heapReport, notifications).catch((err: unknown) => app.log.warn({ err }, 'server memory notice failed'))
  // After listening: reading years of journals must not delay the first page. Like the backfill
  // below, it stops between two conversations at shutdown and resumes at the next start.
  background.run((signal) => turnUsage.importHistory(signal).catch((err: unknown) => app.log.warn({ err }, 'Turn usage history import failed')))
  // Once, for conversations journaled before rows kept an excerpt: one grouped read of the message index.
  try {
    const excerpts = backfillExcerpts(db)
    if (excerpts) app.log.info({ excerpts }, 'Session excerpts backfilled')
  } catch (err) {
    app.log.warn({ err }, 'Session excerpt backfill failed')
  }

  // Same reason: in the background, one conversation at a time.
  background.run((signal) => backfillProgressUpdates(db, signal)
    .then((messages) => { if (messages) app.log.info({ messages }, 'Claude progress updates moved out of reasoning') })
    .catch((err: unknown) => app.log.warn({ err }, 'Claude progress update backfill failed')))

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
    // Producers of work, then runners and browsers, then HTTP and what only it used, the database
    // and the lock (composition.ts).
    await stopServices(services, app)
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

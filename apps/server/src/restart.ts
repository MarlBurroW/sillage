import { execFileSync, spawn } from 'node:child_process'
import { detach } from './detach.js'
import { subsystemLogger } from './logging/logger.js'
import { requestShutdown } from './instance/shutdown.js'

const UNIT = 'sillage.service'

/** Main PID systemd records for the user unit, or null when systemctl or the user bus cannot answer (Docker, bare hosts). 0 means the unit is not running. */
export function readUnitMainPid(): number | null {
  try {
    const out = execFileSync('systemctl', ['--user', 'show', '-p', 'MainPID', '--value', UNIT], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3_000,
    })
    const pid = Number.parseInt(out.trim(), 10)
    return Number.isFinite(pid) ? pid : null
  } catch {
    return null
  }
}

export type RestartMode =
  /** launchd: `KeepAlive` relaunches on any exit, so stopping in order is enough. */
  | 'signal'
  /** This process is the unit's main process: restart the unit through the activated `current` link. */
  | 'systemd'
  /** No systemd answer: stop in order, exit with failure and let the supervisor (`Restart=`, Docker policy, Kubernetes) relaunch. */
  | 'exit'
  /** Another process owns the unit: a scratch server started from an agent shell, a dev checkout. Restarting by unit name would restart production. */
  | 'refuse'

export function restartMode(
  platform: NodeJS.Platform = process.platform,
  pid: number = process.pid,
  mainPid: () => number | null = readUnitMainPid,
): RestartMode {
  if (platform === 'darwin') return 'signal'
  const owner = mainPid()
  if (owner === null) return 'exit'
  return owner === pid ? 'systemd' : 'refuse'
}

/** Whether restartService() would actually restart this server; false for scratch servers so the UI does not promise a restart. */
export function canRestartService(): boolean {
  return restartMode() !== 'refuse'
}

/**
 * `systemctl --user restart` kills this process mid-call, so detach children to survive. The unit is
 * restarted only when this process is its main PID: agent shells inherit the daemon's environment,
 * and any server they start must never restart production. Without systemd (Docker, Helm, launchd,
 * bare hosts) the daemon goes through its ordered shutdown with code 1 rather than `process.exit`,
 * which under tini killed every CLI before it wrote its history.
 */
export function restartService(log: (message: string) => void = (message) => subsystemLogger('daemon').warn(message), mode: RestartMode = restartMode()): boolean {
  if (mode === 'refuse') {
    log(`sillage: restart skipped, this process (pid ${process.pid}) is not the main process of ${UNIT}`)
    return false
  }
  setTimeout(() => {
    if (mode === 'signal' || mode === 'exit') {
      detach(requestShutdown('restart', 1), 'restart')
      return
    }
    try {
      const child = spawn('systemctl', ['--user', 'restart', UNIT], {
        detached: true,
        stdio: 'ignore',
      })
      child.on('error', () => detach(requestShutdown('restart', 1), 'restart'))
      child.unref()
    } catch {
      detach(requestShutdown('restart', 1), 'restart')
    }
  }, 500)
  return true
}

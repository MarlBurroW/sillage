import { subsystemLogger } from '../logging/logger.js'

/**
 * The daemon's one way out. `main.ts` registers its ordered shutdown here, and whatever has to end
 * the process (a signal, a restart with no supervisor to ask, the Desktop launcher closing stdin)
 * requests it instead of calling `process.exit`. A bare exit skipped every step: webhook
 * deliveries unflushed, CLIs killed before they wrote their history (`sessions.stopAll` closes
 * them), browsers and terminals left to tini or the cgroup, the instance lock held.
 */
type ShutdownHandler = (reason: string, code: number) => Promise<void>

let handler: ShutdownHandler | null = null

/** Registers the ordered shutdown; `null` removes it (tests). */
export function onShutdownRequest(next: ShutdownHandler | null): void {
  handler = next
}

/**
 * Stops the daemon in order, then exits with `code`: 0 for a requested stop, 1 for a restart, so
 * Docker, Kubernetes, launchd and `Restart=on-failure` start it again. Never rejects. Before main
 * registers there is nothing to stop yet, so it exits at once.
 */
export function requestShutdown(reason: string, code = 0): Promise<void> {
  if (!handler) {
    process.exit(code)
    return Promise.resolve()
  }
  return handler(reason, code).catch((err: unknown) => {
    subsystemLogger('daemon').error({ err }, 'shutdown failed')
    process.exit(1)
  })
}

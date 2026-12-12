import { compareVersions } from '../../update/version.js'

export type McpServersDelivery = 'argv' | 'initialize'
export type SettingsDelivery = 'argv' | 'initialize'

/**
 * Oldest Claude Code that reads MCP servers from the initialize request. SDK 0.3.333 documents
 * it ("Requires Claude Code 2.1.326 or newer") and a probe confirmed it (1 Dec 2026: 2.1.326
 * applied the servers, 2.1.325 had its session ended by the SDK). Earlier SDKs only promised the
 * bundled CLI, so Sillage used to wait for `claude install` of every new target before keeping
 * secrets off the command line.
 */
export const INITIALIZE_DELIVERY_MIN_VERSION = '2.1.326'

/**
 * Oldest Claude Code that reads inline settings from stdin (`--initialize-fields=settings`).
 * SDK 0.3.346 documents 2.1.327, and a probe confirmed it (12 Dec 2026: 2.1.327, 2.1.334, 2.1.341
 * and 2.1.346 applied them; 2.1.326 exits with "unknown option '--initialize-fields=settings'").
 */
export const SETTINGS_INITIALIZE_MIN_VERSION = '2.1.327'

/**
 * Picks the initialize request for a CLI known to read it, the command line otherwise. Sillage
 * lets users keep their CLI, and an older one ends the session at startup rather than ignoring
 * the field: an unknown or unparseable version keeps the command line, which every CLI accepts.
 */
function initializeWhenSupported(cliVersion: string | null, minVersion: string): 'argv' | 'initialize' {
  if (!cliVersion) return 'argv'
  // compareVersions ranks unparseable versions lowest: a suffixed build string reads as older.
  return compareVersions(cliVersion, minVersion) >= 0 ? 'initialize' : 'argv'
}

/**
 * How launch-time MCP servers reach the CLI. On the command line (`--mcp-config`), their `env`
 * and `headers` are readable by every user of the machine through `ps`; over the initialize
 * request they stay off it. Set explicitly since the SDK's default is now the initialize request.
 */
export function mcpServersDelivery(cliVersion: string | null, minVersion = INITIALIZE_DELIVERY_MIN_VERSION): McpServersDelivery {
  return initializeWhenSupported(cliVersion, minVersion)
}

/**
 * How the inline `settings` (and the `sandbox` option merged into them) reach the CLI. They hold
 * no secret today, but the memory folder, masked instruction roots and deny rules stay out of
 * `ps` over stdin. Set explicitly: since SDK 0.3.346 leaving it unset prints a deprecation
 * warning, and a later SDK makes the initialize request the default, which older CLIs refuse.
 */
export function settingsDelivery(cliVersion: string | null, minVersion = SETTINGS_INITIALIZE_MIN_VERSION): SettingsDelivery {
  return initializeWhenSupported(cliVersion, minVersion)
}

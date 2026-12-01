import { compareVersions } from '../../update/version.js'

export type McpServersDelivery = 'argv' | 'initialize'

/**
 * Oldest Claude Code that reads MCP servers from the initialize request. SDK 0.3.333 documents
 * it ("Requires Claude Code 2.1.326 or newer") and a probe confirmed it (1 Dec 2026: 2.1.326
 * applied the servers, 2.1.325 had its session ended by the SDK). Earlier SDKs only promised the
 * bundled CLI, so Sillage used to wait for `claude install` of every new target before keeping
 * secrets off the command line.
 */
export const INITIALIZE_DELIVERY_MIN_VERSION = '2.1.326'

/**
 * How launch-time MCP servers reach the CLI. On the command line (`--mcp-config`), their `env`
 * and `headers` are readable by every user of the machine through `ps`; over the initialize
 * request they stay off it, but an older CLI has its session ended by the SDK. Sillage lets
 * users keep their CLI, so an older, unknown or unparseable version keeps the command line,
 * set explicitly since the SDK's default is now the initialize request.
 */
export function mcpServersDelivery(cliVersion: string | null, minVersion = INITIALIZE_DELIVERY_MIN_VERSION): McpServersDelivery {
  if (!cliVersion) return 'argv'
  // compareVersions ranks unparseable versions lowest: a suffixed build string reads as older.
  return compareVersions(cliVersion, minVersion) >= 0 ? 'initialize' : 'argv'
}

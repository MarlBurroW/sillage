import type { Config } from '../config.js'

/**
 * `host:port` at which processes on this machine reach the daemon: agents' MCP servers dial it
 * back. A wildcard bind is reached through IPv4 loopback; a specific address only answers there.
 */
export function loopbackAuthority(config: Config): string {
  const host = ['0.0.0.0', '::', ''].includes(config.server.host) ? '127.0.0.1' : config.server.host
  return `${host.includes(':') ? `[${host}]` : host}:${config.server.port}`
}

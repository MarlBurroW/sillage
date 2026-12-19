import { OpencodeServer } from './server.js'
import { opencodeGeneration, type OpencodeGeneration } from './version-guard.js'

/**
 * Configuration of a server that only reads or connects. Self-update stays disabled: probes must
 * not change the binary, and each major names the switch its way. Providers declared in Sillage
 * go to 2.x, the only major that takes them in this shape: without them a probe would list
 * neither their models nor their accounts.
 */
export function probeConfig(generation: OpencodeGeneration, providers: Record<string, unknown> = {}): object {
  if (generation !== 2) return { autoupdate: false }
  return { update: 'disable', ...(Object.keys(providers).length > 0 ? { providers } : {}) }
}

/**
 * Start opencode serve for catalog/directory commands/fork reading. No stream or injection: probe
 * sees actual machine configuration. `read` learns which server generation answers, since routes
 * differ between majors.
 */
export async function withProbeServer<T>(
  binary: string,
  cwd: string,
  read: (server: OpencodeServer, generation: OpencodeGeneration) => Promise<T>,
  providers: Record<string, unknown> = {},
): Promise<T> {
  const generation = await opencodeGeneration(binary)
  const server = await OpencodeServer.start({ binary, cwd, generation, config: probeConfig(generation, providers) })
  try {
    return await read(server, generation)
  } finally {
    // Gone before the read returns: a fork read here is resumed next by another server, on the
    // same database.
    await server.close()
  }
}

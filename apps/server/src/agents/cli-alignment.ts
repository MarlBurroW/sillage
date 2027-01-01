import { readFile, realpath, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareCliVersions, isAcpAgent, PREFERRED_CLI_RELEASES } from '@sillage/protocol'
import type { Logger } from '../logging/logger.js'
import type { AgentRegistry } from './registry.js'
import type { CliInstaller } from './cli-install.js'
import type { CliDescription } from './cli-binary.js'

/** Only an upgrade within a generation is safe unattended. OpenCode 1 to 2 migrates its database. */
export function needsCliUpgrade(cli: CliDescription): boolean {
  if (isAcpAgent(cli.agent) || !cli.enabled || !cli.installable || !cli.installed || !cli.version) return false
  const target = PREFERRED_CLI_RELEASES[cli.agent].version
  return cli.version.split('.')[0] === target.split('.')[0] && (compareCliVersions(cli.version, target) ?? 0) < 0
}

async function readOptional(file: string): Promise<string | null> {
  try { return (await readFile(file, 'utf8')).trim() }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/**
 * The operator opts one data directory in. Staging checks can run the exact same bundle with
 * another data directory, and a rollback can leave the previous process alive for a moment.
 */
export async function alignInstalledClis(
  install: string, data: string, registry: Pick<AgentRegistry, 'all'>, installer: Pick<CliInstaller, 'deploy'>,
  log: Logger, modulePath = fileURLToPath(import.meta.url),
): Promise<void> {
  const optIn = join(install, 'align-installed-clis')
  const current = join(install, 'current')
  if (await readOptional(optIn) !== data) return
  const release = await realpath(current)
  const stillCurrent = async () => await readOptional(optIn) === data && await realpath(current) === release
  const last = join(install, 'last-cli-alignment')
  if (!(await realpath(modulePath)).startsWith(release + sep) || await readOptional(last) === release) return
  const attempts: Promise<boolean>[] = []
  for (const { kind, cli } of registry.all()) {
    if (isAcpAgent(kind) || !cli.installable) continue
    try {
      const installed = await cli.describe(true)
      if (!needsCliUpgrade(installed)) continue
      log.info({ kind, from: installed.version, to: PREFERRED_CLI_RELEASES[kind].version }, 'Requesting CLI upgrade')
      attempts.push(installer.deploy(kind, stillCurrent))
    } catch (err) {
      log.warn({ err, kind }, 'CLI probe failed during deployment')
    }
  }
  if (!(await Promise.all(attempts)).every(Boolean) || !await stillCurrent()) return
  await writeFile(last, release + '\n', { mode: 0o600 })
  log.info({ release }, 'Installed CLI versions checked')
}

import { existsSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { UpdateChannel } from '@sillage/protocol'
import { operationalEnv } from '../config.js'
import { INSTANCE_PROFILE } from '../instance/profile.js'

/** Real path of this module: inside `<install>/releases/<version>/` when started through the `current` link. */
const MODULE_PATH = fileURLToPath(import.meta.url)

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

/** Whether the code at `modulePath` is one of the installer's releases. Agent shells inherit the daemon's SILLAGE_INSTALL_DIR, so a server started from a checkout or worktree must not trust the variable alone, or its update would swap production's `current` link. */
export function runsFromInstall(dir: string, modulePath: string = MODULE_PATH): boolean {
  const releases = realpathOrNull(join(dir, 'releases'))
  const self = realpathOrNull(modulePath)
  return releases !== null && self !== null && self.startsWith(releases + sep)
}

/** install.sh systemd units set SILLAGE_INSTALL_DIR; Docker images set SILLAGE_UPDATE_CHANNEL=docker. Check /.dockerenv for derived images missing that variable. Never permit built-in updates for other layouts (development checkouts or unknown installations), which would overwrite unmanaged files. */
export function detectChannel(modulePath: string = MODULE_PATH): UpdateChannel {
  // Desktop replaces the entire app with its new version; its bundled server
  // bundles never modifies its own files.
  if (INSTANCE_PROFILE === 'desktop') return 'desktop'
  const env = operationalEnv()
  if (env.updateChannel === 'docker' || existsSync('/.dockerenv')) {
    return 'docker'
  }
  const dir = env.installDir
  if (dir && runsFromInstall(dir, modulePath)) return 'installer'
  return 'none'
}

/** Where the options of this server's container are written, Docker's or the Helm chart's; null outside a container. */
export function containerSetup(channel: UpdateChannel = detectChannel(), env: NodeJS.ProcessEnv = process.env): 'docker' | 'helm' | null {
  if (channel !== 'docker') return null
  return env.KUBERNETES_SERVICE_HOST ? 'helm' : 'docker'
}

/** Installer layout root containing releases and the current symlink. */
export function installDir(): string {
  const dir = operationalEnv().installDir
  if (!dir) throw new Error('SILLAGE_INSTALL_DIR non défini')
  return dir
}

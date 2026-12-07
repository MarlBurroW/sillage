import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { Db } from '@sillage/db'
import { forbidden, HttpError, notFound } from './http/errors.js'
import { isDeniedFolder } from './projects/folder-path.js'
import { outsideFilesAllowed } from './settings/app-settings.js'

/**
 * Files outside every project: what a thread cites by absolute path (a system config, a file in
 * another folder) and what free explorer folders show. Not a security boundary, since every
 * agent runs as the same system user and can read these files anyway: the admin setting decides
 * whether Sillage's own screens reach them. Refusals name the setting, so that the user (and the
 * agent told about it in its prompt) knows where to change it.
 */
export function outsideFilesDisabled(): HttpError {
  return forbidden('outside_files_disabled', 'Files outside projects are turned off. An admin can turn them on in Settings › Files.')
}

export function assertOutsideFilesAllowed(db: Db): void {
  if (!outsideFilesAllowed(db)) throw outsideFilesDisabled()
}

/**
 * Path to read or write for an absolute path outside the scope's folders. Checks the real path
 * against the kernel's pseudo-filesystems, like the explorer, so a symlink cannot lead there. A
 * write may name a file that does not exist yet, in a folder that does.
 */
export async function outsideFilePath(db: Db, path: string, mode: 'read' | 'write'): Promise<string> {
  if (!isAbsolute(path)) throw notFound('entry_not_found', 'Entry not found.')
  assertOutsideFilesAllowed(db)
  let real = await realpath(path).catch(() => null)
  if (real === null) {
    // A dangling symlink would create its target on write: refuse it like the workspace does.
    if (mode === 'read' || (await lstat(path).catch(() => null))) throw notFound('entry_not_found', 'Entry not found.')
    const parent = await realpath(dirname(path)).catch(() => {
      throw notFound('entry_not_found', 'Entry not found.')
    })
    real = join(parent, basename(path))
  }
  if (isDeniedFolder(real) || isDeniedFolder(path)) {
    throw forbidden('system_directory_denied', 'This system directory cannot be browsed.')
  }
  return real
}

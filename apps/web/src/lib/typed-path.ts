import type { FsEntryDto } from '@sillage/protocol'

/** Whether the server would take it for a whole path: its system may be Windows, the browser's another. */
export const isAbsolutePath = (path: string) => path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)

/** Without the separators at its end, except those of a root. */
export const bareFolder = (path: string) => path.trim().replace(/(.)[\\/]+$/, '$1')
/** The last folder of a path; a root is its own name. */
export const folderName = (path: string) => bareFolder(path).split(/[\\/]/).pop() || path

/** Already an address, whatever the forge: nothing to look for among the repositories of an account. */
export const isRepoAddress = (value: string) => /:\/\/|^[^\s/]+@[^\s/]+:/.test(value.trim())

/** The counterpart of `homeRelativePath`: a typed `~` is the home folder of the account running Sillage. */
export function fullPath(typed: string, homeDir: string | undefined): string {
  const path = typed.trim()
  const home = homeDir?.replace(/[\\/]+$/, '')
  return home && /^~(?:[\\/]|$)/.test(path) ? home + path.slice(1) : path
}

/** The folder one is typing in, with its separator, and the start of a name in it. */
export function splitPath(path: string): { inside: string; start: string } {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
  return { inside: path.slice(0, at), start: path.slice(at) }
}

/** The separator a path is written with. */
export const separatorOf = (path: string) => (path.includes('\\') && !path.includes('/') ? '\\' : '/')

/**
 * What the start of a name leaves of a folder. Once it is the whole name of one, all of them again:
 * the one chosen is seen among its neighbours, and another is one press away.
 */
export function matchFolders(entries: readonly FsEntryDto[], start: string): FsEntryDto[] {
  const wanted = start.toLowerCase()
  if (entries.some((entry) => entry.name === start)) return [...entries]
  return entries.filter((entry) => entry.name.toLowerCase().startsWith(wanted))
}

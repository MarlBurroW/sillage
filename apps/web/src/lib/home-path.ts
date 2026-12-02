/**
 * A server path as people read it: the home folder of the account running Sillage becomes `~`.
 * Paths outside it, or an unknown home (logged-out pages, older servers), stay whole. Both
 * separators count, since a Windows desktop reports `C:\Users\…` paths.
 */
export function homeRelativePath(path: string, homeDir: string | undefined): string {
  const home = homeDir?.replace(/[\\/]+$/, '')
  if (!home || !path.startsWith(home)) return path
  const rest = path.slice(home.length)
  if (rest === '') return '~'
  // `/home/alexandra` is not inside `/home/alex`.
  return /^[\\/]/.test(rest) ? `~${rest}` : path
}

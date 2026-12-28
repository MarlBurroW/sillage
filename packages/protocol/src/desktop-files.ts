/** Only data formats that have no built-in viewer get a system open action on a thread link.
 * In particular, "binary" is never permission to run a program. */
const external = new Set([
  'streamdeckplugin', 'streamdeckprofile', 'streamdeckicons', 'vsix',
  'zip', '7z', 'rar', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'zst',
  'psd', 'ai', 'indd', 'sketch', 'blend', 'dwg', 'dxf', 'epub', 'mobi',
  'sqlite', 'sqlite3', 'db', 'ttf', 'otf',
])

export function desktopFileAction(path: string): 'open' | 'reveal' | null {
  const name = path.split(/[\\/]/).at(-1) ?? ''
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return null
  const extension = name.slice(dot + 1).toLowerCase()
  if (external.has(extension)) return 'open'
  return /^(exe|msi|msix|com|scr|lnk|url|appref-ms|appimage|desktop|dmg|pkg|deb|rpm|jar|dll|so|dylib|bin|iso)$/.test(extension) ? 'reveal' : null
}

export type DesktopFileRequest =
  | { action: 'folder'; path: string }
  | { action: 'reveal' | 'open'; base: string; path: string }

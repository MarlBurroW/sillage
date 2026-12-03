import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { USER_BROWSER_EXTENSION_FOLDER } from '@sillage/protocol'

/** The built extension: `apps/browser-extension/dist` in development, `dist/browser-extension` in a release. */
export function extensionDist(): string | null {
  const candidates = [join(import.meta.dirname, '../../../browser-extension/dist'), join(import.meta.dirname, 'browser-extension')]
  return candidates.find((dir) => existsSync(join(dir, 'manifest.json'))) ?? null
}

/** The extension version this Sillage hands out, which linked browsers are compared with. */
export function bundledExtensionVersion(): string | null {
  const dist = extensionDist()
  if (!dist) return null
  try {
    const { version } = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8')) as { version?: unknown }
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

/** Folder the zip unpacks to: the one people pick in “Load unpacked”. */
export const EXTENSION_FOLDER = USER_BROWSER_EXTENSION_FOLDER

/**
 * The extension as one account downloads it: the built files plus a `config.json` naming the
 * instance and carrying a single-use ticket, so loading the folder links the browser with no
 * typing. The ticket expires quickly; after that the popup's link button takes over.
 */
export function extensionZip(distDir: string, config: { instance: string; ticket: string }): Uint8Array {
  const files: Zippable = {}
  for (const path of walk(distDir)) {
    const name = relative(distDir, path).split('\\').join('/')
    if (name === 'config.json') continue
    files[`${EXTENSION_FOLDER}/${name}`] = readFileSync(path)
  }
  files[`${EXTENSION_FOLDER}/config.json`] = strToU8(`${JSON.stringify(config, null, 2)}\n`)
  return zipSync(files, { level: 6 })
}

/**
 * The same files in a folder the Desktop app keeps, for this machine's Chrome to load in place:
 * nothing to unzip, and no copy in Downloads to delete by mistake. Written over the previous copy
 * file by file, so a Chrome that loaded it keeps a whole extension. `config.json` goes last: an
 * extension waiting for a link reads it again on its own and links with the new ticket.
 */
export function writeExtensionFolder(distDir: string, target: string, config: { instance: string; ticket: string }): void {
  for (const path of walk(distDir)) {
    const name = relative(distDir, path)
    if (name === 'config.json') continue
    mkdirSync(dirname(join(target, name)), { recursive: true })
    copyFileSync(path, join(target, name))
  }
  const temporary = join(target, 'config.json.tmp')
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`)
  renameSync(temporary, join(target, 'config.json'))
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

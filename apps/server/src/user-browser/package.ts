import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { strToU8, zipSync, type Zippable } from 'fflate'

/** Folder the zip unpacks to: the one people pick in “Load unpacked”. */
export const EXTENSION_FOLDER = 'sillage-extension'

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

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

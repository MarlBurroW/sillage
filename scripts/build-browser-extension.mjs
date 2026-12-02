import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const { zipSync } = createRequire(join(root, 'apps/server/package.json'))('fflate')
const source = join(root, 'apps/browser-extension/public')
const output = join(root, 'apps/server/dist/browser-extension.zip')
const entries = {}

// Package only the extension's public directory: no tests, source maps or build dependencies.
async function collect(directory) {
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) await collect(file)
    else if (entry.isFile()) entries[relative(source, file).replaceAll('\\', '/')] = [await readFile(file), { mtime: new Date('2020-01-01T00:00:00Z') }]
    else throw new Error(`Unexpected extension asset: ${file}`)
  }
}

await collect(source)
const manifest = JSON.parse(entries['manifest.json'][0].toString())
if (manifest.manifest_version !== 3) throw new Error('Expected a Manifest V3 extension')
await mkdir(dirname(output), { recursive: true })
const archive = zipSync(entries, { level: 9 })
await writeFile(output, archive)
console.log(`Browser extension: ${Object.keys(entries).length} files, ${archive.length} bytes`)

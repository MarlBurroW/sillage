// The package uploaded to the Chrome Web Store: the built extension without the manifest's `key`
// (the store signs with its own and keeps the ID it gave at the first upload) and without a
// stamped `config.json` (store installs link through Sillage's link dialog). Written to `out/`.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const out = join(root, 'out')
const stage = join(out, 'store-package')
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'))
delete manifest.key

rmSync(stage, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync(dist, stage, { recursive: true })
rmSync(join(stage, 'config.json'), { force: true })
writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
const zip = join(out, `sillage-extension-${manifest.version}-store.zip`)
rmSync(zip, { force: true })
// `-X` leaves out file attributes the store has no use for.
execFileSync('zip', ['-q', '-r', '-X', zip, '.'], { cwd: stage })
console.log(zip)

// Compiles the TypeScript sources and copies the static files next to them: `dist/` is the
// folder people load with “Load unpacked”, and the one the daemon zips for download.
import { execFileSync } from 'node:child_process'
import { cpSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
// Resolved rather than run from PATH: `tsc` is a `.cmd` shim on Windows release builders.
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
rmSync(dist, { recursive: true, force: true })
execFileSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.json')], { stdio: 'inherit' })
cpSync(join(root, 'static'), dist, { recursive: true })

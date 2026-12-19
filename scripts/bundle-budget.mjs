#!/usr/bin/env node
/**
 * Warns when the web's entry chunk nears the service worker's precache limit, and names what
 * weighs in it. Past 3 MiB vite-plugin-pwa fails the build; this speaks before that, while the
 * margin melts one static import at a time (CodeMirror arrived through a dialog's import chain).
 *
 *   node scripts/bundle-budget.mjs   after `pnpm --filter @sillage/web build`
 *
 * Sizes per package are those of the original sources in the sourcemap: a ranking, not the
 * minified share. Prints a GitHub annotation in CI; never fails.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const LIMIT = 3 * 1024 * 1024
const WARN_AT = 2.75 * 1024 * 1024
const dist = join(import.meta.dirname, '../apps/web/dist')

const entry = /assets\/index-[^"]+\.js/.exec(readFileSync(join(dist, 'index.html'), 'utf8'))?.[0]
if (!entry) {
  console.error('No entry chunk in apps/web/dist/index.html: build the web first.')
  process.exit(1)
}
const size = readFileSync(join(dist, entry)).length
const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MiB`
console.log(`Entry chunk ${entry}: ${mib(size)} of the ${mib(LIMIT)} precache limit.`)
if (size < WARN_AT) process.exit(0)

let ranking = ''
try {
  const map = JSON.parse(readFileSync(join(dist, `${entry}.map`), 'utf8'))
  const bySource = new Map()
  map.sources.forEach((source, index) => {
    const pkg = /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/.exec(source)?.[1]
    const key = pkg ?? source.replace(/^.*\/src\//, 'src/')
    bySource.set(key, (bySource.get(key) ?? 0) + (map.sourcesContent?.[index]?.length ?? 0))
  })
  ranking = [...bySource].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, bytes]) => `${name} ${Math.round(bytes / 1024)} KB`).join(', ')
} catch {
  ranking = 'no sourcemap to rank contributors'
}
const message = `The web entry chunk is ${mib(size)}, near the ${mib(LIMIT)} precache limit. Largest sources: ${ranking}. Load heavy modules lazily.`
console.log(process.env.GITHUB_ACTIONS ? `::warning title=Web bundle near its limit::${message}` : `Warning: ${message}`)

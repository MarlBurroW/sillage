import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

// Export only preview assets, so the preview server never exposes the repository.
const source = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(source, '../../..')
const destination = process.argv[2]
if (!destination) throw new Error('Usage: node build.mjs <output-directory>')
await mkdir(destination, { recursive: true })

for (const file of ['index.html', 'prototype.css', 'prototype.js', 'notes.js']) {
  await copyFile(resolve(source, file), resolve(destination, file))
}
await cp(resolve(source, 'media'), resolve(destination, 'media'), { recursive: true })
await copyFile(resolve(root, 'apps/web/src/styles/tokens.css'), resolve(destination, 'tokens.css'))
await copyFile(resolve(root, 'apps/web/public/favicon.svg'), resolve(destination, 'favicon.svg'))
// The primary button's turning rim and the base reset only live in the built stylesheet. A
// worktree without a build can point at another tree's with SILLAGE_WEB_DIST.
const dist = process.env.SILLAGE_WEB_DIST ?? resolve(root, 'apps/web/dist')
const page = await readFile(resolve(dist, 'index.html'), 'utf8').catch(() => {
  throw new Error(`No web build in ${dist}: build apps/web or set SILLAGE_WEB_DIST`)
})
const stylesheet = page.match(/assets\/index-[^"]+\.css/)?.[0]
if (!stylesheet) throw new Error(`No stylesheet referenced by ${dist}/index.html`)
await copyFile(resolve(dist, stylesheet), resolve(destination, 'app.css'))

// The logo comes from its component, never from a copy that could drift.
const logo = await readFile(resolve(root, 'apps/web/src/components/Logo.tsx'), 'utf8')
const logoPaths = [...logo.matchAll(/<path [^>]*\/>/g)].map(([tag]) => tag).join('')
if (!logoPaths) throw new Error('Logo paths missing in Logo.tsx')
await writeFile(resolve(destination, 'marks.js'), `export const logo = ${JSON.stringify(logoPaths)}\n`)
console.log(`Preview exported to ${destination}`)

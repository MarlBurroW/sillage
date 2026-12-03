import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

// Export only preview assets, so the preview server never exposes the repository.
const source = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(source, '../../..')
const destination = process.argv[2]
if (!destination) throw new Error('Usage: node build.mjs <output-directory>')
await mkdir(destination, { recursive: true })

for (const file of ['index.html', 'prototype.css', 'prototype.js', 'data.js', 'icons.js']) {
  await copyFile(resolve(source, file), resolve(destination, file))
}
// The app's own tokens and sidebar rules, so rows and lines look exactly like the real ones.
await copyFile(resolve(root, 'apps/web/src/styles/tokens.css'), resolve(destination, 'tokens.css'))
await copyFile(resolve(root, 'apps/web/src/styles/sidebar.css'), resolve(destination, 'sidebar.css'))
await copyFile(resolve(root, 'apps/web/public/favicon.svg'), resolve(destination, 'favicon.svg'))
// The board reuses its components' utility classes, which only the built stylesheet holds. A
// worktree without a build can point at another tree's with SILLAGE_WEB_DIST.
const dist = process.env.SILLAGE_WEB_DIST ?? resolve(root, 'apps/web/dist')
const page = await readFile(resolve(dist, 'index.html'), 'utf8').catch(() => {
  throw new Error(`No web build in ${dist}: build apps/web or set SILLAGE_WEB_DIST`)
})
const stylesheet = page.match(/assets\/index-[^"]+\.css/)?.[0]
if (!stylesheet) throw new Error(`No stylesheet referenced by ${dist}/index.html`)
await copyFile(resolve(dist, stylesheet), resolve(destination, 'app.css'))

// CLI marks come from the protocol data and the logo from its component, never from a copy that
// could drift. Node strips the types of agent-marks.ts on import.
const { AGENT_MARKS } = await import(pathToFileURL(resolve(root, 'packages/protocol/src/agent-marks.ts')).href)
const logo = await readFile(resolve(root, 'apps/web/src/components/Logo.tsx'), 'utf8')
const logoPaths = [...logo.matchAll(/<path [^>]*\/>/g)].map(([tag]) => tag).join('')
if (!logoPaths) throw new Error('Logo paths missing in Logo.tsx')
const marks = Object.fromEntries(Object.entries(AGENT_MARKS).map(([agent, mark]) => [agent, {
  viewBox: mark.viewBox,
  fill: mark.color ?? 'currentColor',
  body: mark.paths.map((path) => `<path d="${path.d}"${path.opacity === undefined ? '' : ` opacity="${path.opacity}"`}/>`).join(''),
}]))
marks.logo = logoPaths
await writeFile(resolve(destination, 'marks.js'), `export const marks = ${JSON.stringify(marks)}\n`)
console.log(`Preview exported to ${destination}`)

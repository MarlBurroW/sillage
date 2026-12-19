// Pages builds without installing the workspace. Check the committed pages
// before translation can silently substitute an English capture for a missing one.
import { readFileSync, readdirSync, statSync } from 'node:fs'

const site = new URL('../site/', import.meta.url)
const origin = 'https://usesillage.dev'
const files = readdirSync(site, { recursive: true }).filter((file) => /\.(html|css)$/.test(file))
const checked = new Set()
const missing = new Set()

function check(reference, file) {
  if (!reference || reference.startsWith('#')) return
  const url = new URL(reference, origin + '/' + file)
  if (url.origin !== origin) return
  const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname
  if (checked.has(path)) return
  const target = new URL(path.slice(1), site)
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) missing.add(file + ' → ' + path)
  checked.add(path)
}

for (const file of files) {
  const text = readFileSync(new URL(file, site), 'utf8')
  if (file.endsWith('.css')) {
    for (const [, url] of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) check(url, file)
  } else {
    for (const [, url] of text.matchAll(/\s(?:href|src|poster|data-poster)="([^"]+)"/g)) check(url, file)
    for (const [, image] of text.matchAll(/<meta property="og:image" content="([^"]+)"/g)) check(image, file)
    for (const [, sources] of text.matchAll(/\s(?:srcset|imagesrcset)="([^"]+)"/g)) {
      for (const candidate of sources.split(',')) check(candidate.trim().split(/\s+/)[0], file)
    }
  }
}

if (missing.size) throw new Error('Missing local assets\n' + [...missing].join('\n'))
console.log('Checked ' + checked.size + ' local paths across ' + files.length + ' site files')

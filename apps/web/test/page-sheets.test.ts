import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { test } from 'node:test'

const SRC = join(import.meta.dirname, '../src')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8').replace(/\/\*.*?\*\//gs, '')

test('a class belongs to one page\'s sheet', () => {
  // A page's sheet arrives with it, or ahead of it while nothing happens, and stays: the same name in
  // another one repaints a page already on the screen. What index.css holds is common ground.
  const common = new Set([...read('styles/index.css').matchAll(/@import '\.\/([\w-]+\.css)'/g)].map(([, name]) => name!).concat('index.css'))
  const sheets = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.css') && !common.has(basename(path)))
  assert.ok(sheets.length > 10)
  const owners = new Map<string, Set<string>>()
  for (const sheet of sheets) {
    for (const [, selectors] of read(sheet).matchAll(/(?:^|[{};])\s*([^{};@]+)\{/g)) {
      for (const selector of selectors!.split(',').map((one) => one.trim())) {
        if (/^\.[\w-]+$/.test(selector)) owners.set(selector, (owners.get(selector) ?? new Set()).add(sheet))
      }
    }
  }
  assert.deepEqual([...owners].filter(([, named]) => named.size > 1).map(([name, named]) => `${name}: ${[...named].join(', ')}`), [])
})

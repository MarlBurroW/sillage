import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { LANDMARK_ANCHORS, TOUR_ANCHORS } from '../../web/src/components/tour/anchors.js'

// The welcome agent points at real elements (`show_interface`) through `tourAnchor('<id>')`. The
// interface moves often: this is where an anchor left without its element, or an element marked
// with an unknown anchor, is caught, instead of a highlight silently missing for every new account.
const webSrc = fileURLToPath(new URL('../../web/src/', import.meta.url))

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'tour' ? [] : sources(path)
    return entry.name.endsWith('.tsx') ? [path] : []
  })
}

test('every interface anchor marks an element that exists, and only those are used', () => {
  const anchored = new Map<string, string[]>()
  for (const file of sources(webSrc)) {
    for (const match of readFileSync(file, 'utf8').matchAll(/tourAnchor\('([a-z-]+)'\)/g)) {
      anchored.set(match[1]!, [...(anchored.get(match[1]!) ?? []), file.slice(webSrc.length)])
    }
  }
  const anchors: readonly string[] = TOUR_ANCHORS
  for (const id of anchors) {
    assert.ok(anchored.has(id), `nothing carries tourAnchor('${id}'): put it back on the element that plays that part`)
  }
  for (const [id, files] of anchored) {
    assert.ok(anchors.includes(id), `tourAnchor('${id}') in ${files.join(', ')} is not an interface anchor`)
  }
  // Every landmark the agent can name reaches at least one anchor.
  for (const [landmark, ids] of Object.entries(LANDMARK_ANCHORS)) assert.ok(ids.length > 0, landmark)
})

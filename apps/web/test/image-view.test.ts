import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AT_REST, MAX_ZOOM, pinchedZoom, stretched, within, zoomAround } from '../src/lib/image-view'

const stage = { width: 400, height: 800 }
/** Fits the width, leaves room above and below. */
const picture = { width: 400, height: 300 }

test('a picture that fits stays in the middle, a larger one stops at its edges', () => {
  assert.deepEqual(within({ x: 90, y: -90, zoom: 1 }, picture, stage), AT_REST)
  // Twice as large: 200 px past each side, and still shorter than the stage.
  assert.deepEqual(within({ x: 900, y: 90, zoom: 2 }, picture, stage), { x: 200, y: 0, zoom: 2 })
  assert.deepEqual(within({ x: -900, y: -900, zoom: 4 }, picture, stage), { x: -600, y: -200, zoom: 4 })
})

test('under a finger the picture goes past its edge, less than the finger does', () => {
  const inside = { x: 150, y: 0, zoom: 2 }
  assert.deepEqual(stretched(inside, picture, stage), inside)
  const { x } = stretched({ x: 300, y: 0, zoom: 2 }, picture, stage)
  assert.ok(x > 200 && x < 300, `went to ${x}`)
  assert.ok(stretched({ x: 500, y: 0, zoom: 2 }, picture, stage).x > x)
})

test('a zoom keeps under the fingers what was there', () => {
  const at = { x: 120, y: -60 }
  const view = { x: 30, y: 10, zoom: 1.5 }
  /** The point of the picture seen at `at`. */
  const under = (seen: typeof view) => [(at.x - seen.x) / seen.zoom, (at.y - seen.y) / seen.zoom].map((value) => Math.round(value * 1000) / 1000)
  assert.deepEqual(under(zoomAround(view, 4, at)), under(view))
  assert.deepEqual(zoomAround(zoomAround(AT_REST, 3, at), 1, at), { x: 0, y: 0, zoom: 1 })
})

test('a pinch answers past both ends without going far', () => {
  assert.equal(pinchedZoom(3), 3)
  assert.ok(pinchedZoom(0.5) > 0.5 && pinchedZoom(0.5) < 1)
  assert.ok(pinchedZoom(0) > 0.2)
  assert.ok(pinchedZoom(40) > MAX_ZOOM && pinchedZoom(40) < MAX_ZOOM + 4)
})

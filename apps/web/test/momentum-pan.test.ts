import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { LONG_PRESS_MS } from '../src/lib/long-press'
import { MomentumPan, glideDistance, glideDuration, releaseVelocity, rubberBand, springBack, type MomentumPanHandlers } from '../src/lib/momentum-pan'

// Frames and timers under the test's hand: the class reads the browser's own.
let now = 0
let frames = new Map<number, (time: number) => void>()
let timers = new Map<number, { at: number; run: () => void }>()
let ids = 0
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }

beforeEach(() => {
  now = 1000
  frames = new Map()
  timers = new Map()
  Object.assign(globalThis, {
    requestAnimationFrame: (run: (time: number) => void) => { frames.set(++ids, run); return ids },
    cancelAnimationFrame: (id: number) => { frames.delete(id) },
    setTimeout: (run: () => void, ms: number) => { timers.set(++ids, { at: now + ms, run }); return ids },
    clearTimeout: (id: number) => { timers.delete(id) },
  })
})
afterEach(() => { Object.assign(globalThis, real) })

function advance(ms: number) {
  for (const end = now + ms; now < end;) {
    now = Math.min(end, now + 16)
    for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.run() }
    const due = [...frames.values()]
    frames.clear()
    for (const run of due) run(now)
  }
}

function surface(options: Partial<MomentumPanHandlers> = {}) {
  const seen: string[] = []
  let y = 0
  let calls = 0
  const pan = new MomentumPan({
    onPan: (_dx, dy) => { y += dy; calls++ },
    onRest: () => seen.push('rest'),
    onTap: () => { seen.push('tap') },
    ...options,
  })
  return { pan, seen, get y() { return y }, get calls() { return calls } }
}

/** One finger down the screen by `distance` in `ms`, lifted `pause` after its last movement. */
function drag(pan: MomentumPan, distance: number, ms: number, pause = 0) {
  pan.down({ x: 100, y: 100 }, now)
  const steps = Math.round(ms / 16)
  for (let step = 1; step <= steps; step++) {
    advance(16)
    pan.move({ x: 100, y: 100 + (distance * step) / steps }, now)
  }
  advance(pause)
  pan.up(now)
}

test('the surface follows the finger one to one, once per frame', () => {
  const list = surface()
  list.pan.down({ x: 100, y: 100 }, now)
  list.pan.move({ x: 100, y: 112 }, now)
  for (let y = 113; y <= 140; y++) list.pan.move({ x: 100, y }, now)
  assert.equal(list.calls, 0, 'nothing before the frame')
  advance(16)
  assert.equal(list.calls, 1)
  assert.equal(list.y, 28)
})

test('a lift at speed glides on and slows down, a paused finger stops dead', () => {
  const flung = surface()
  drag(flung.pan, 300, 160)
  const lifted = flung.y
  assert.ok(flung.pan.moving)
  advance(200)
  const early = flung.y - lifted
  advance(200)
  const later = flung.y - lifted - early
  assert.ok(early > 150, `the glide starts at the finger's speed (${early})`)
  assert.ok(later < early, 'and slows down')
  advance(5000)
  assert.deepEqual(flung.seen, ['rest'])
  assert.ok(!flung.pan.moving)

  const placed = surface()
  drag(placed.pan, 300, 160, 100)
  const at = placed.y
  advance(1000)
  assert.equal(placed.y, at)
  assert.deepEqual(placed.seen, ['rest'])
})

test('a touch stops the glide, and is not a tap', () => {
  const list = surface()
  drag(list.pan, 300, 160)
  advance(100)
  list.pan.down({ x: 100, y: 300 }, now)
  const caught = list.y
  advance(40)
  assert.equal(list.pan.up(now), true, 'no click comes of it')
  advance(500)
  assert.equal(list.y, caught)
  assert.deepEqual(list.seen, ['rest'])
})

test('a surface at its end ends the glide', () => {
  let left = 3
  const list = surface({ onPan: (_dx, _dy, _at, phase) => phase === 'glide' ? --left > 0 : true })
  drag(list.pan, 300, 160)
  advance(1000)
  assert.equal(left, 0)
  assert.deepEqual(list.seen, ['rest'])
})

test('a still finger taps, or presses once held, and then no longer pans', () => {
  const tapped = surface()
  tapped.pan.down({ x: 10, y: 10 }, now)
  tapped.pan.move({ x: 14, y: 13 }, now)
  assert.equal(tapped.pan.up(now), false, 'the click is left to the surface')
  assert.deepEqual(tapped.seen, ['tap'])

  const held: string[] = []
  const list = surface({ onLongPress: () => held.push('press'), onHold: (at) => held.push(`hold ${at.y}`), onHoldEnd: () => held.push('end') })
  list.pan.down({ x: 10, y: 10 }, now)
  advance(LONG_PRESS_MS + 20)
  list.pan.move({ x: 10, y: 80 }, now)
  advance(16)
  list.pan.up(now)
  assert.deepEqual(held, ['press', 'hold 80', 'end'])
  assert.equal(list.y, 0)
  assert.deepEqual(list.seen, [])
})

test('moving before the delay cancels the long press', () => {
  const held: string[] = []
  const list = surface({ onLongPress: () => held.push('press') })
  drag(list.pan, 60, 320, 400)
  advance(600)
  assert.deepEqual(held, [])
})

test('a vertical surface leaves a sideways finger to what surrounds it', () => {
  const list = surface({ vertical: true })
  list.pan.down({ x: 100, y: 100 }, now)
  list.pan.move({ x: 130, y: 104 }, now)
  assert.ok(!list.pan.following)
  list.pan.move({ x: 130, y: 300 }, now)
  advance(16)
  assert.equal(list.y, 0)
})

test('speed is read at the end of the movement, and bounded', () => {
  const samples = [{ x: 0, y: 0, t: 0 }, { x: 0, y: 10, t: 200 }, { x: 0, y: 110, t: 250 }]
  assert.equal(releaseVelocity(samples, 250).y, 2)
  assert.equal(releaseVelocity(samples, 320).y, 0)
  assert.equal(releaseVelocity([{ x: 0, y: 0, t: 0 }, { x: 0, y: 900, t: 10 }], 10).y, 8)
  assert.equal(releaseVelocity([], 0).y, 0)
})

test('a glide covers what its duration says, and an end resists without a limit on the finger', () => {
  assert.ok(Math.abs(glideDistance(2, glideDuration(2)) - 990) < 10)
  assert.equal(glideDuration(0), 0)
  assert.ok(rubberBand(100, 600) > 40 && rubberBand(100, 600) < 60)
  assert.ok(rubberBand(100_000, 600) < 600)
  assert.equal(rubberBand(-100, 600), -rubberBand(100, 600))
  assert.equal(springBack(40, 0, 0), 40)
  assert.ok(springBack(40, 0, 600) < 1)
})

test('a glide can be ended from outside, a finger cannot', () => {
  const view = surface()
  drag(view.pan, 200, 160)
  advance(48)
  const at = view.y
  assert.ok(at > 200)
  view.pan.settle()
  advance(200)
  assert.equal(view.y, at)
  view.pan.down({ x: 0, y: 0 }, now)
  view.pan.settle()
  view.pan.move({ x: 0, y: 20 }, now)
  view.pan.move({ x: 0, y: 60 }, now)
  advance(16)
  assert.ok(view.y > at, 'the finger still moves it')
})

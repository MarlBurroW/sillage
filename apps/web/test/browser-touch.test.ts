import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { BrowserClientMessage } from '@sillage/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useTouchGesture } from '../src/components/browser/touch-driving'

// Frames and timers under the test's hand, as in momentum-pan.test.ts.
let now = 0
let frames: ((time: number) => void)[] = []
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }

beforeEach(() => {
  now = 1000
  frames = []
  Object.assign(globalThis, {
    requestAnimationFrame: (run: (time: number) => void) => frames.push(run),
    cancelAnimationFrame: () => { frames = [] },
    setTimeout: () => 0,
    clearTimeout: () => {},
  })
})
afterEach(() => { Object.assign(globalThis, real) })

const frame = () => {
  now += 16
  const due = frames
  frames = []
  for (const run of due) run(now)
}

/** A page drawn at half its size, whose picture covers the first 400 pixels of the view. */
const place = ({ clientX, clientY }: { clientX: number; clientY: number }) =>
  clientY > 400 ? null : { x: clientX * 2, y: clientY * 2, ratio: 2 }

function gesture() {
  const sent: BrowserClientMessage[] = []
  let touch!: ReturnType<typeof useTouchGesture>
  renderToStaticMarkup(createElement(() => {
    touch = useTouchGesture((message) => { sent.push(message) }, 'tab-1')
    return null
  }))
  const at = (type: 'down' | 'move' | 'up', clientX: number, clientY: number) => touch(type, { clientX, clientY, timeStamp: now }, place)
  return { sent, at, wheels: () => sent.filter((message) => message.t === 'wheel') }
}

test('a flung page goes on gliding after the finger, one message a frame', () => {
  const { at, wheels } = gesture()
  at('down', 100, 380)
  for (let y = 360; y >= 200; y -= 20) {
    // Two moves in the same frame, as a 120 Hz screen sends them.
    at('move', 100, y + 10)
    at('move', 100, y)
    const before = wheels().length
    frame()
    assert.ok(wheels().length - before <= 1)
  }
  at('up', 100, 200)
  const dragged = wheels().reduce((sum, wheel) => sum + wheel.deltaY, 0)
  assert.ok(dragged > 0 && dragged <= 360, `the page follows the finger, in its own pixels: ${dragged}`)
  for (let index = 0; index < 400; index++) frame()
  const total = wheels().reduce((sum, wheel) => sum + wheel.deltaY, 0)
  assert.ok(total > dragged + 400, `the glide goes on: ${dragged} -> ${total}`)
  const settled = wheels().length
  for (let index = 0; index < 20; index++) frame()
  assert.equal(wheels().length, settled, 'and ends')
})

test('what the finger landed on scrolls until the end, even past the edge of the page', () => {
  const { at, wheels } = gesture()
  at('down', 50, 390)
  for (const y of [400, 430, 460]) {
    at('move', 60, y)
    frame()
  }
  assert.ok(wheels().length > 0)
  assert.ok(wheels().every((wheel) => wheel.x === 100 && wheel.y === 780))
})

test('a tap clicks once and scrolls nothing', () => {
  const { sent, at } = gesture()
  at('down', 40, 50)
  now += 60
  at('up', 40, 50)
  frame()
  assert.deepEqual(sent.map((message) => message.t === 'mouse' ? [message.type, message.x, message.y] : message.t),
    [['mousePressed', 80, 100], ['mouseReleased', 80, 100]])
})

test('a touch on a gliding page stops it, without a click', () => {
  const { sent, at, wheels } = gesture()
  at('down', 100, 380)
  for (let y = 350; y >= 200; y -= 30) {
    at('move', 100, y)
    frame()
  }
  at('up', 100, 200)
  frame()
  frame()
  at('down', 100, 300)
  const stopped = wheels().length
  for (let index = 0; index < 10; index++) frame()
  at('up', 100, 300)
  assert.equal(wheels().length, stopped)
  assert.ok(sent.every((message) => message.t === 'wheel'))
})

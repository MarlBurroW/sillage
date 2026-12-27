import { setTimeout as delay } from 'node:timers/promises'

/**
 * One finger on the page, through the browser's own touch events: `tap()` alone says nothing of a
 * finger that rests, trembles, scrolls or carries something. The context needs `hasTouch`.
 *
 *   const finger = await fingerOn(page)
 *   await finger.hold(row)                    // rests on it, then lifts: its menu opens
 *   await finger.down(card); await delay(600) // held: it lifts off the board
 *   await finger.move([x, y]); await finger.up()
 *
 * A place is a locator, whose centre is touched, or a point.
 */
export async function fingerOn(page) {
  const cdp = await page.context().newCDPSession(page)
  let at = [0, 0]
  const send = (type, timestamp) => cdp.send('Input.dispatchTouchEvent', { type, timestamp, touchPoints: type === 'touchEnd' ? [] : [{ x: at[0], y: at[1] }] })
  const pointOf = async (place) => {
    if (Array.isArray(place)) return place
    await place.scrollIntoViewIfNeeded()
    const box = await place.boundingBox()
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  const finger = {
    async down(place) {
      at = await pointOf(place)
      await send('touchStart')
    },
    /** Goes there in a straight line, a move per frame. */
    async move(place, { ms = 250 } = {}) {
      const from = at
      const to = await pointOf(place)
      const steps = Math.max(1, Math.round(ms / 16))
      for (let step = 1; step <= steps; step++) {
        at = [from[0] + (to[0] - from[0]) * step / steps, from[1] + (to[1] - from[1]) * step / steps]
        await send('touchMove')
        await delay(ms / steps)
      }
    },
    up: () => send('touchEnd'),
    /**
     * Thrown from one point to another in `ms`. Each event carries the time it would have had: a
     * busy machine sends them late, and a throw read from the clock would then be a slow drag.
     */
    async fling(from, to, { ms = 100 } = {}) {
      const start = Date.now() / 1000
      const steps = Math.max(3, Math.round(ms / 16))
      at = await pointOf(from)
      const [x, y] = at
      const end = await pointOf(to)
      await send('touchStart', start)
      for (let step = 1; step <= steps; step++) {
        at = [x + (end[0] - x) * step / steps, y + (end[1] - y) * step / steps]
        await send('touchMove', start + (ms * step) / steps / 1000)
      }
      await send('touchEnd', start + (ms + 8) / 1000)
    },
    /** Longer than the app's long press (`LONG_PRESS_MS`), even on a busy machine. */
    async hold(place, { ms = 700 } = {}) {
      await finger.down(place)
      await delay(ms)
      await finger.up()
    },
  }
  return finger
}

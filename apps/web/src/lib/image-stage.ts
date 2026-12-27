import { AT_REST, clampZoom, MAX_ZOOM, pinchedZoom, stretched, within, zoomAround, type Size, type View } from './image-view'
import { releaseVelocity, rubberBand, type PanPoint, type PanSample } from './momentum-pan'
import { leaves } from './use-sheet-drag'

/**
 * The fingers and the mouse on the image viewer. A picture that fits is held like a photo: sideways
 * to the next one, down to put it away. Larger than its stage, it is moved within its edges, and
 * two fingers zoom where they are. Everything follows the hand in the page itself, without React.
 */

const SLOP_PX = 6
const DOUBLE_TAP_MS = 280
const DOUBLE_TAP_PX = 36
const DOUBLE_TAP_ZOOM = 2.5
/** Between two pictures while one slides in after the other. */
const GAP_PX = 16
/** What a pull downwards is measured against: let go of past a part of it, the picture leaves. */
const PULL_PX = 260
const SOFT = 'cubic-bezier(0.32, 0.72, 0, 1)'
/** Slope at the start of this curve, over the time and distance below, is the finger's own speed. */
const THROWN = { ms: 600, ease: 'cubic-bezier(0.2, 0.7, 0.4, 1)', travel: 180 }

export interface Stage {
  /** `from` is where it starts, to grow out of a thumbnail. */
  glide: (to: View, options?: { from?: View; ms?: number }) => void
  zoomBy: (factor: number) => void
  /** Zoom at which one pixel of the file is one of the screen. */
  zoomTo: (zoom: number) => void
  rest: () => void
  /** To the next picture or the previous one. */
  turn: (step: 1 | -1) => void
  view: () => View
}

export interface StageOptions {
  stage: HTMLElement
  /** Holds the pictures side by side. */
  track: HTMLElement
  /** The one on show: what zooms and moves. */
  current: () => HTMLElement | null
  /** Its size when it fits, as turned. */
  picture: () => Size
  /** Whether there is another picture that way. */
  has: (step: 1 | -1) => boolean
  /** The next one is in place: it becomes the current one before this returns. */
  onTurned: (step: 1 | -1) => void
  onZoom: (zoom: number) => void
  onTap: () => void
  /** Pulled down by that share of the way out, 0 once back. */
  onPull: (share: number) => void
  onLeave: () => void
}

type Mode = 'undecided' | 'pan' | 'pinch' | 'page' | 'pull' | 'left alone'

export function watchStage(options: StageOptions): { stage: Stage; stop: () => void } {
  const { stage, track, current } = options
  const fingers = new Map<number, PanPoint>()
  let view: View = AT_REST
  let mode: Mode = 'left alone'
  let start: PanPoint = { x: 0, y: 0 }
  let from: View = AT_REST
  let samples: PanSample[] = []
  let pinch = { spread: 1, middle: { x: 0, y: 0 }, view: AT_REST }
  /** The row of pictures, away from its place while one replaces the other. */
  let offset = 0
  let slipped = 0
  let turning: { step: 1 | -1; timer: ReturnType<typeof setTimeout> } | null = null
  let tap: { at: PanPoint; timer: ReturnType<typeof setTimeout> } | null = null
  let touching = false

  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
  const size = (): Size => ({ width: stage.clientWidth, height: stage.clientHeight })
  /** A point of the screen, from the middle of the stage. */
  const seen = (event: { clientX: number; clientY: number }): PanPoint => {
    const box = stage.getBoundingClientRect()
    return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 }
  }

  const place = (next: View) => {
    view = next
    const node = current()
    if (node) node.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.zoom})`
  }
  const glide: Stage['glide'] = (to, { from: start, ms = 300 } = {}) => {
    const node = current()
    if (!node) return
    if (start) {
      node.style.transition = 'none'
      place(start)
      void node.offsetWidth
    }
    node.style.transition = still() ? 'none' : `transform ${ms}ms ${ms === THROWN.ms ? THROWN.ease : SOFT}`
    place(to)
    options.onZoom(to.zoom)
  }
  /** A finger stops the picture where it is seen. */
  const hold = () => {
    const node = current()
    if (!node) return
    const { a, e, f } = new DOMMatrixReadOnly(getComputedStyle(node).transform)
    node.style.transition = 'none'
    place({ x: e, y: f, zoom: a || 1 })
  }

  const slide = (to: number, ms = 0) => {
    offset = to
    track.style.transition = ms && !still() ? `translate ${ms}ms ${SOFT}` : 'none'
    track.style.translate = to ? `${to}px 0` : ''
  }
  const span = () => stage.clientWidth + GAP_PX
  const turned = () => {
    if (!turning) return
    const { step, timer } = turning
    clearTimeout(timer)
    turning = null
    // Both in one go: the row returns to its place as the pictures move by one.
    const left = current()
    if (left) left.style.transition = left.style.transform = ''
    view = AT_REST
    options.onTurned(step)
    slide(0)
  }
  const turn = (step: 1 | -1, ms = 320) => {
    turned()
    if (!options.has(step)) return
    slide(-step * span(), ms)
    turning = { step, timer: setTimeout(turned, still() ? 0 : ms) }
  }

  const settle = () => {
    const zoom = Math.min(MAX_ZOOM, view.zoom)
    const next = zoom <= 1 ? AT_REST : within(zoom === view.zoom ? view : zoomAround(view, zoom, pinch.middle), options.picture(), size())
    glide(next)
  }

  const startPinch = () => {
    const [one, two] = [...fingers.values()]
    if (!one || !two) return
    if (mode === 'page') slide(0, 200)
    if (mode === 'pull') options.onPull(0)
    mode = 'pinch'
    pinch = { spread: Math.max(1, Math.hypot(one.x - two.x, one.y - two.y)), middle: { x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 }, view }
  }

  const down = (event: PointerEvent) => {
    if (event.button !== 0 || fingers.size > 1) return
    event.preventDefault()
    try { stage.setPointerCapture(event.pointerId) } catch { /* Already lifted. */ }
    touching = event.pointerType !== 'mouse'
    fingers.set(event.pointerId, seen(event))
    if (turning) {
      // Caught between two pictures: it goes on from where they are seen, already on the new one.
      const { step } = turning
      const [x = '0'] = getComputedStyle(track).translate.split(' ')
      turned()
      slide(Number.parseFloat(x) + step * span())
    } else hold()
    if (fingers.size === 2) return startPinch()
    start = seen(event)
    from = view
    slipped = offset
    samples = [{ ...start, t: event.timeStamp }]
    mode = offset ? 'page' : 'undecided'
  }

  const move = (event: PointerEvent) => {
    if (!fingers.has(event.pointerId)) return
    const at = seen(event)
    fingers.set(event.pointerId, at)
    if (mode === 'pinch') {
      const [one, two] = [...fingers.values()]
      if (!one || !two) return
      const middle = { x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 }
      const zoom = pinchedZoom((pinch.view.zoom * Math.hypot(one.x - two.x, one.y - two.y)) / pinch.spread)
      const next = zoomAround(pinch.view, zoom, pinch.middle)
      return place({ zoom, x: next.x + middle.x - pinch.middle.x, y: next.y + middle.y - pinch.middle.y })
    }
    samples.push({ ...at, t: event.timeStamp })
    if (samples.length > 24) samples.shift()
    const [dx, dy] = [at.x - start.x, at.y - start.y]
    if (mode === 'undecided') {
      if (Math.hypot(dx, dy) < SLOP_PX) return
      if (view.zoom > 1.01) mode = 'pan'
      // A mouse has buttons and keys for the rest, and drags nothing by accident.
      else if (!touching) mode = 'left alone'
      else mode = Math.abs(dx) > Math.abs(dy) ? 'page' : dy > 0 ? 'pull' : 'left alone'
    }
    if (mode === 'pan') place(stretched({ zoom: view.zoom, x: from.x + dx, y: from.y + dy }, options.picture(), size()))
    else if (mode === 'page') {
      const to = slipped + dx
      slide(options.has(to < 0 ? 1 : -1) ? to : rubberBand(to, stage.clientWidth))
    } else if (mode === 'pull') {
      const share = Math.max(0, dy) / stage.clientHeight
      place({ x: dx, y: dy > 0 ? dy : rubberBand(dy, stage.clientHeight), zoom: 1 - Math.min(0.3, share * 0.6) })
      options.onPull(Math.min(1, share * 1.8))
    }
  }

  const tapped = (at: PanPoint) => {
    if (tap && Math.hypot(tap.at.x - at.x, tap.at.y - at.y) < DOUBLE_TAP_PX) {
      clearTimeout(tap.timer)
      tap = null
      zoomOn(at, DOUBLE_TAP_ZOOM)
      return
    }
    if (tap) clearTimeout(tap.timer)
    tap = { at, timer: setTimeout(() => { tap = null; options.onTap() }, DOUBLE_TAP_MS) }
  }
  const zoomOn = (at: PanPoint, least: number) => {
    if (view.zoom > 1.01) return glide(AT_REST)
    const [picture, room] = [options.picture(), size()]
    // Enough to fill the screen: a long screenshot is a sliver otherwise.
    const zoom = Math.min(8, Math.max(least, room.width / picture.width, room.height / picture.height))
    glide(within(zoomAround(AT_REST, zoom, at), picture, room))
  }

  const up = (event: PointerEvent) => {
    const at = fingers.get(event.pointerId)
    if (!at) return
    fingers.delete(event.pointerId)
    if (fingers.size > 0) {
      // One of two fingers lifted: the other goes on moving the picture.
      if (mode !== 'pinch') return
      if (view.zoom <= 1) { mode = 'left alone'; return settle() }
      mode = 'pan'
      start = [...fingers.values()][0]!
      from = view
      samples = []
      return
    }
    const speed = releaseVelocity(samples, event.timeStamp)
    const ended = mode
    mode = 'left alone'
    if (ended === 'undecided') {
      if (event.type === 'pointerup' && touching) tapped(at)
      else settle()
    } else if (ended === 'pinch') settle()
    else if (ended === 'pan') {
      const [picture, room] = [options.picture(), size()]
      const inside = within(view, picture, room)
      const caught = inside.x !== view.x || inside.y !== view.y
      if (caught || (!speed.x && !speed.y)) return caught ? settle() : undefined
      glide(within({ zoom: view.zoom, x: view.x + speed.x * THROWN.travel, y: view.y + speed.y * THROWN.travel }, picture, room), { ms: THROWN.ms })
    } else if (ended === 'page') {
      const step = offset < 0 ? 1 : -1
      if (offset && event.type === 'pointerup' && options.has(step) && leaves(Math.abs(offset), -step * speed.x, stage.clientWidth)) turn(step)
      else slide(0, 300)
    } else if (ended === 'pull') {
      if (event.type === 'pointerup' && leaves(view.y, speed.y, PULL_PX)) return options.onLeave()
      options.onPull(0)
      glide(AT_REST)
    }
  }

  const wheel = (event: WheelEvent) => {
    event.preventDefault()
    hold()
    // Two fingers spread on a trackpad arrive as a wheel with Ctrl, in fine steps.
    const factor = event.ctrlKey ? Math.exp(-event.deltaY * 0.01) : event.deltaY < 0 ? 1.1 : 1 / 1.1
    place(within(zoomAround(view, clampZoom(view.zoom * factor), seen(event)), options.picture(), size()))
    options.onZoom(view.zoom)
  }
  // From a finger, the second tap has already zoomed.
  const doubleClick = (event: MouseEvent) => { if (!touching) zoomOn(seen(event), 2) }

  const listeners = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up, dblclick: doubleClick }
  for (const [name, listener] of Object.entries(listeners)) stage.addEventListener(name, listener as EventListener)
  stage.addEventListener('wheel', wheel, { passive: false })

  const zoomTo = (zoom: number) => glide(within(zoomAround(view, clampZoom(zoom), { x: 0, y: 0 }), options.picture(), size()), { ms: 200 })
  return {
    stage: { glide, zoomTo, turn, zoomBy: (factor) => zoomTo(view.zoom * factor), rest: () => glide(AT_REST), view: () => view },
    stop: () => {
      if (tap) clearTimeout(tap.timer)
      if (turning) clearTimeout(turning.timer)
      for (const [name, listener] of Object.entries(listeners)) stage.removeEventListener(name, listener as EventListener)
      stage.removeEventListener('wheel', wheel)
    },
  }
}

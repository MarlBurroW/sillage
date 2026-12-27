/**
 * A finger on a surface the browser cannot scroll by itself: a terminal drawn on a canvas, the
 * picture of a remote page. The surface follows the finger, then glides on once it lifts with the
 * deceleration of a native list; the next touch stops it. Distances come once per frame at most,
 * so a fast finger never queues more work, or more messages, than the screen can show.
 */

import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX } from './long-press'

export interface PanPoint { x: number; y: number }

export interface MomentumPanHandlers {
  /**
   * The finger or the glide moved by this much since the last call, `at` being where the finger is
   * or was lifted. Returning false ends a glide: nothing is left to scroll that way.
   */
  onPan: (dx: number, dy: number, at: PanPoint, phase: 'drag' | 'glide') => boolean | void
  /** The surface comes to rest: glide over, or finger lifted without one. */
  onRest?: () => void
  /** A short press that moved nothing and stopped no glide. Return true when it was used: no click follows. */
  onTap?: (at: PanPoint) => boolean | void
  /** The finger stayed in place: from here on it no longer pans, `onHold` follows it instead. */
  onLongPress?: (at: PanPoint) => void
  onHold?: (at: PanPoint) => void
  onHoldEnd?: () => void
  /** The surface only moves up and down: a sideways finger is left to what surrounds it. */
  vertical?: boolean
}

/** What a scroll view of iOS keeps of its speed each millisecond (`decelerationRate.normal`). */
const DECELERATION = 0.998
const DECAY = -Math.log(DECELERATION)
/** Speeds, in pixels per millisecond: below the first a lift is a stop, above the last it is noise. */
const MIN_FLING = 0.12
const REST = 0.02
const MAX_FLING = 8
/** Speed is read over the end of the movement only; a finger that paused before lifting has none. */
const VELOCITY_WINDOW_MS = 90
const PAUSE_MS = 50

export interface PanSample extends PanPoint { t: number }

/** Speed of a finger as it lifts, in pixels per millisecond. */
export function releaseVelocity(samples: readonly PanSample[], liftedAt: number): PanPoint {
  const last = samples.at(-1)
  if (!last || liftedAt - last.t > PAUSE_MS) return { x: 0, y: 0 }
  const first = samples.find((sample) => last.t - sample.t <= VELOCITY_WINDOW_MS)!
  const elapsed = last.t - first.t
  if (elapsed <= 0) return { x: 0, y: 0 }
  const clamp = (value: number) => Math.abs(value) < MIN_FLING ? 0 : Math.max(-MAX_FLING, Math.min(MAX_FLING, value))
  return { x: clamp((last.x - first.x) / elapsed), y: clamp((last.y - first.y) / elapsed) }
}

/** Distance covered by a glide `elapsed` milliseconds after a lift at `velocity`. */
export function glideDistance(velocity: number, elapsed: number): number {
  return (velocity * (1 - Math.exp(-DECAY * elapsed))) / DECAY
}

/** How long a glide lasts before it is too slow to see. */
export function glideDuration(velocity: number): number {
  return Math.abs(velocity) <= REST ? 0 : Math.log(Math.abs(velocity) / REST) / DECAY
}

/** Pulling past an end: the surface resists more and more, and never moves by its whole size. */
export function rubberBand(distance: number, size: number): number {
  if (size <= 0) return 0
  return Math.sign(distance) * (1 - 1 / ((Math.abs(distance) * 0.55) / size + 1)) * size
}

/**
 * The way back from past an end, `elapsed` milliseconds after being `offset` away and moving at
 * `velocity`: a critically damped spring, so it returns without swinging past.
 */
export function springBack(offset: number, velocity: number, elapsed: number): number {
  const stiffness = 0.012
  return (offset + (velocity + stiffness * offset) * elapsed) * Math.exp(-stiffness * elapsed)
}

export class MomentumPan {
  private samples: PanSample[] = []
  private pending: PanPoint = { x: 0, y: 0 }
  private last: PanPoint = { x: 0, y: 0 }
  private start: PanPoint = { x: 0, y: 0 }
  private state: 'idle' | 'pressed' | 'panning' | 'holding' = 'idle'
  /** This touch stopped a glide: it is neither a tap nor a long press. */
  private caught = false
  private frame: number | null = null
  private gliding = false
  private press: ReturnType<typeof setTimeout> | null = null

  constructor(private handlers: MomentumPanHandlers) {}

  get moving(): boolean {
    return this.gliding || this.state === 'panning'
  }

  /** Whether this touch is still for the surface, rather than given up as a sideways one. */
  get following(): boolean {
    return this.state !== 'idle'
  }

  down(at: PanPoint, time: number): void {
    this.caught = this.gliding
    this.stop()
    this.state = 'pressed'
    this.start = this.last = { x: at.x, y: at.y }
    this.samples = [{ x: at.x, y: at.y, t: time }]
    if (this.handlers.onLongPress && !this.caught) {
      this.press = setTimeout(() => {
        this.press = null
        if (this.state !== 'pressed') return
        this.state = 'holding'
        this.handlers.onLongPress!(this.last)
      }, LONG_PRESS_MS)
    }
  }

  move(at: PanPoint, time: number): void {
    if (this.state === 'idle') return
    if (this.state === 'holding') {
      this.last = { x: at.x, y: at.y }
      this.handlers.onHold?.(this.last)
      return
    }
    if (this.state === 'pressed') {
      if (Math.hypot(at.x - this.start.x, at.y - this.start.y) < LONG_PRESS_SLOP_PX) return
      this.cancelPress()
      if (this.handlers.vertical && Math.abs(at.x - this.start.x) > Math.abs(at.y - this.start.y)) {
        this.state = 'idle'
        this.handlers.onRest?.()
        return
      }
      this.state = 'panning'
      // The slop is not given back: starting from here, the surface does not jump by it.
      this.last = { x: at.x, y: at.y }
      this.samples = [{ x: at.x, y: at.y, t: time }]
      return
    }
    this.pending.x += at.x - this.last.x
    this.pending.y += at.y - this.last.y
    this.last = { x: at.x, y: at.y }
    this.samples.push({ x: at.x, y: at.y, t: time })
    if (this.samples.length > 24) this.samples.shift()
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null
      this.flush('drag')
    })
  }

  /** Whether the touch was used here: the platform must not make a click of it. */
  up(time: number): boolean {
    const { state } = this
    this.cancelPress()
    this.state = 'idle'
    if (state === 'holding') this.handlers.onHoldEnd?.()
    else if (state === 'pressed') {
      if (!this.caught) return this.handlers.onTap?.(this.last) === true
      this.handlers.onRest?.()
    } else if (state === 'panning') {
      if (this.frame !== null) cancelAnimationFrame(this.frame)
      this.frame = null
      this.flush('drag')
      this.glide(releaseVelocity(this.samples, time))
    } else return false
    return true
  }

  cancel(): void {
    const { state } = this
    this.stop()
    this.state = 'idle'
    if (state === 'holding') this.handlers.onHoldEnd?.()
    else if (state !== 'idle') this.handlers.onRest?.()
  }

  /** Stops whatever is moving, without a word to the surface: the caller is taking over. */
  stop(): void {
    this.cancelPress()
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    this.pending = { x: 0, y: 0 }
    this.gliding = false
  }

  /** Ends a glide where it is; a finger on the surface is left alone. */
  settle(): void {
    if (this.gliding) this.stop()
  }

  private cancelPress(): void {
    if (this.press !== null) clearTimeout(this.press)
    this.press = null
  }

  private flush(phase: 'drag' | 'glide'): boolean {
    const { x, y } = this.pending
    if (x === 0 && y === 0) return true
    this.pending = { x: 0, y: 0 }
    return this.handlers.onPan(x, y, this.last, phase) !== false
  }

  private glide(velocity: PanPoint): void {
    const duration = Math.max(glideDuration(velocity.x), glideDuration(velocity.y))
    if (duration === 0) {
      this.handlers.onRest?.()
      return
    }
    this.gliding = true
    let started: number | null = null
    let covered: PanPoint = { x: 0, y: 0 }
    const step = (now: number) => {
      this.frame = null
      // The first frame moves too: the finger left at speed, and a frame spent still shows as a hitch.
      started ??= now - 16
      const elapsed = Math.min(now - started, duration)
      const next = { x: glideDistance(velocity.x, elapsed), y: glideDistance(velocity.y, elapsed) }
      this.pending = { x: next.x - covered.x, y: next.y - covered.y }
      covered = next
      const goesOn = this.flush('glide')
      // The surface may have stopped the glide itself while moving.
      if (!this.gliding) return
      if (goesOn && elapsed < duration) this.frame = requestAnimationFrame(step)
      else {
        this.gliding = false
        this.handlers.onRest?.()
      }
    }
    this.frame = requestAnimationFrame(step)
  }
}

/**
 * Follows one finger on `node`. Touch events rather than pointer events: refusing the movement is
 * what keeps WebKit from scrolling or closing something around the surface, and a tap left alone
 * still becomes the click the surface expects.
 */
export function bindMomentumPan(node: HTMLElement, handlers: MomentumPanHandlers): { pan: MomentumPan; dispose: () => void } {
  const pan = new MomentumPan(handlers)
  let finger: number | null = null
  const find = (list: TouchList) => Array.from(list).find((touch) => touch.identifier === finger)
  const point = (touch: Touch): PanPoint => ({ x: touch.clientX, y: touch.clientY })

  const start = (event: TouchEvent) => {
    const touch = event.changedTouches[0]
    // A second finger is a pinch: nothing here answers to it, and neither finger scrolls alone.
    if (finger !== null || event.touches.length > 1 || !touch) {
      if (finger !== null) pan.cancel()
      finger = null
      return
    }
    finger = touch.identifier
    pan.down(point(touch), event.timeStamp)
  }
  const move = (event: TouchEvent) => {
    const touch = find(event.changedTouches)
    if (!touch) return
    pan.move(point(touch), event.timeStamp)
    if (pan.following && event.cancelable) event.preventDefault()
  }
  const end = (event: TouchEvent) => {
    if (!find(event.changedTouches)) return
    finger = null
    if (pan.up(event.timeStamp) && event.cancelable) event.preventDefault()
  }
  const cancel = () => {
    if (finger === null) return
    finger = null
    pan.cancel()
  }
  node.addEventListener('touchstart', start, { passive: true })
  node.addEventListener('touchmove', move, { passive: false })
  node.addEventListener('touchend', end, { passive: false })
  node.addEventListener('touchcancel', cancel)
  return {
    pan,
    dispose: () => {
      pan.stop()
      node.removeEventListener('touchstart', start)
      node.removeEventListener('touchmove', move)
      node.removeEventListener('touchend', end)
      node.removeEventListener('touchcancel', cancel)
    },
  }
}

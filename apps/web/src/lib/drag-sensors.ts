import { KeyboardSensor, MouseSensor, useSensor, useSensors, type KeyboardCoordinateGetter, type SensorInstance, type SensorProps } from '@dnd-kit/core'
import type { TouchEvent as ReactTouchEvent } from 'react'
import { haptic } from './haptics'
import { LONG_PRESS_SLOP_PX, carryHeldItem, followPress } from './long-press'

/** Put on a visible handle (with `touch-action: none`): pulling it drags at once, there is no other gesture to wait for. */
export const DRAG_GRIP = { 'data-drag-grip': '' } as const
const GRIP_START_PX = 4
/** How long the item takes to catch up with the finger, which is already some way off when the drag starts. */
const CATCH_UP_MS = 120

/**
 * Touch drag-and-drop that shares its long press with the item's menu. dnd-kit's own TouchSensor
 * lifts the item at the end of its delay without any movement: resting a finger before scrolling
 * moved cards and sessions around, a slow tap opened nothing, and it kept a blocking touchmove
 * listener on the window of every page. Here the finger rests, the menu opens, and only a real
 * move from there carries the item, closing the menu; lifting in place is not a drag at all.
 */
export class TouchDragSensor implements SensorInstance {
  static activators = [{
    eventName: 'onTouchStart' as const,
    handler: ({ nativeEvent }: ReactTouchEvent) => nativeEvent.touches.length === 1,
  }]

  autoScrollEnabled = true
  private readonly touch: Touch
  private readonly target: EventTarget
  private readonly grip: boolean
  /** A move carries the item from now on, instead of scrolling the list. */
  private armed: boolean
  private startedAt: number | null = null
  private finger: { x: number; y: number }
  private frame = 0
  private unfollow: (() => void) | null = null

  constructor(private readonly props: SensorProps<object>) {
    this.touch = (props.event as TouchEvent).changedTouches[0]!
    // Touch events keep going to where the finger landed, even once that node has left the page.
    this.target = this.touch.target
    this.finger = this.origin
    this.grip = this.target instanceof Element && this.target.closest('[data-drag-grip]') !== null
    this.armed = this.grip
    this.target.addEventListener('touchmove', this.onMove, { passive: false })
    this.target.addEventListener('touchend', this.onEnd)
    this.target.addEventListener('touchcancel', this.onCancel)
    document.addEventListener('visibilitychange', this.onCancel)
    if (this.grip) return
    this.unfollow = followPress({ held: () => { this.armed = true }, lost: this.onCancel })
    // dnd-kit has to be told, but only after it has taken this sensor in.
    if (!this.unfollow) queueMicrotask(this.onCancel)
  }

  private get origin() {
    return { x: this.touch.clientX, y: this.touch.clientY }
  }

  private readonly onMove = (event: Event) => {
    if (!this.armed) return
    const moved = [...(event as TouchEvent).touches].find((touch) => touch.identifier === this.touch.identifier)
    if (!moved) return
    if (event.cancelable) event.preventDefault()
    this.finger = { x: moved.clientX, y: moved.clientY }
    if (this.startedAt === null) {
      const { x, y } = this.origin
      if (Math.hypot(this.finger.x - x, this.finger.y - y) <= (this.grip ? GRIP_START_PX : LONG_PRESS_SLOP_PX)) return
      this.startedAt = performance.now()
      carryHeldItem()
      haptic('lift')
      this.props.onStart(this.origin)
    }
    this.follow()
  }

  private readonly follow = () => {
    cancelAnimationFrame(this.frame)
    const caughtUp = Math.min(1, (performance.now() - this.startedAt!) / CATCH_UP_MS)
    const { x, y } = this.origin
    this.props.onMove({ x: x + (this.finger.x - x) * caughtUp, y: y + (this.finger.y - y) * caughtUp })
    if (caughtUp < 1) this.frame = requestAnimationFrame(this.follow)
  }

  private readonly onEnd = () => {
    this.detach()
    if (this.startedAt === null) this.props.onAbort(this.props.active)
    else haptic('drop')
    this.props.onEnd()
  }

  private readonly onCancel = () => {
    this.detach()
    if (this.startedAt === null) this.props.onAbort(this.props.active)
    this.props.onCancel()
  }

  private detach() {
    cancelAnimationFrame(this.frame)
    this.unfollow?.()
    this.target.removeEventListener('touchmove', this.onMove)
    this.target.removeEventListener('touchend', this.onEnd)
    this.target.removeEventListener('touchcancel', this.onCancel)
    document.removeEventListener('visibilitychange', this.onCancel)
  }
}

const noop = () => {}
/**
 * Ref for the element around draggable items. iOS decides when the finger lands whether a page may
 * hold back a scroll, so the listener that allows it has to be there before; kept on the list, no
 * other scroller waits for the page's code.
 */
export function dragSurface(node: HTMLElement | null): (() => void) | undefined {
  if (!node) return
  node.addEventListener('touchmove', noop, { passive: false })
  return () => node.removeEventListener('touchmove', noop)
}

const MOUSE = { activationConstraint: { distance: 6 } }

/**
 * How sortable lists are dragged. The mouse after a few pixels, so that a click stays a click; a
 * finger by the grip at once, by the item after the long press and a real move; the keyboard where
 * the list offers it.
 */
export function useDragSensors({ keyboard }: { keyboard?: KeyboardCoordinateGetter } = {}) {
  const mouse = useSensor(MouseSensor, MOUSE)
  const touch = useSensor(TouchDragSensor)
  const keys = useSensor(KeyboardSensor, { coordinateGetter: keyboard })
  return useSensors(mouse, touch, keyboard ? keys : null)
}

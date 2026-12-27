import { useEffect, useRef, type RefObject } from 'react'
import { LONG_PRESS_MS } from './long-press'
import { releaseVelocity, rubberBand, type PanSample } from './momentum-pan'
import { keyboardIsOpen, lowerKeyboard } from './viewport'

/**
 * The finger moves the layer it is on, and throws it away: a sheet down, the tool panel
 * right, a notification up or aside. One gesture for all of them, on the element itself, so
 * that each keeps its own way of closing.
 *
 * Touch events rather than pointer events: only a cancelled `touchmove` keeps iOS from scrolling
 * what is under the finger, and it must be the first one. The direction is therefore settled on the
 * first movement, for the whole touch: toward the exit with nothing left to scroll that way, the
 * layer follows; anything else belongs to the content.
 */

export type DragDirection = 'down' | 'up' | 'left' | 'right'

/** Movement below which a finger is only resting, in CSS pixels. */
const SLOP_PX = 3
/** Speed that throws the layer whatever the distance, in pixels per millisecond. */
const FLICK = 0.4
/** Share of its size past which a layer let go of leaves. */
const PAST = 0.4
/** Whether a layer let go of `offset` pixels from its place, at `speed`, leaves or comes back. */
export function leaves(offset: number, speed: number, size: number): boolean {
  if (speed > FLICK) return offset > SLOP_PX * 2
  // Past the middle but on its way back: the finger changed its mind.
  return offset > size * PAST && speed > -FLICK / 3
}

/** Milliseconds a thrown layer takes to cover what is left, at the finger's speed. */
export function exitTime(left: number, speed: number): number {
  return Math.round(Math.min(280, Math.max(120, speed > 0 ? left / speed : 280)))
}

/** Controls that use the movement themselves. */
const OWN_GESTURE = 'input[type=range], [data-no-drag], .cm-editor, .xterm, iframe'

function takesGesture(target: Element, layer: Element): boolean {
  if (target.closest(OWN_GESTURE)) return true
  // A field being typed in: the finger places the caret or selects.
  if (target === document.activeElement && target.matches('input, textarea, [contenteditable="true"]')) return true
  const selection = getSelection()
  if (selection && !selection.isCollapsed && layer.contains(selection.anchorNode)) return true
  // Handles of sortable rows, drawing surfaces: they turned the browser's own gestures off.
  for (let node: Element | null = target; node && node !== layer; node = node.parentElement) {
    if (getComputedStyle(node).touchAction === 'none') return true
  }
  return false
}

/** Whether something between the finger and the layer still has content to scroll the way the finger goes. */
function scrolls(target: Element, layer: Element, toward: DragDirection): boolean {
  const vertical = toward === 'down' || toward === 'up'
  for (let node: Element | null = target; node; node = node.parentElement) {
    const [size, box, at] = vertical ? [node.scrollHeight, node.clientHeight, node.scrollTop] : [node.scrollWidth, node.clientWidth, node.scrollLeft]
    if (size > box + 1) {
      const style = getComputedStyle(node)
      if (/auto|scroll/.test(vertical ? style.overflowY : style.overflowX)) {
        // Pulling down or right uncovers what is before; the other two, what is after.
        if (toward === 'down' || toward === 'right' ? at > 0 : at < size - box - 1) return true
      }
    }
    if (node === layer) return false
  }
  return false
}

export interface SheetDrag {
  toward: DragDirection
  enabled: boolean
  /** The layer is let go of on its way out. `false` brings it back: it has something to ask first. */
  onDismiss: () => boolean | void
  /** The layer stays mounted once away (tool panel, a card's details) instead of leaving the page. */
  stays?: boolean
  /** What dims the page: lightens as the layer leaves. */
  scrim?: () => HTMLElement | null
  /** Each way the finger holds the layer or lets go of it. */
  onDragging?: (dragging: boolean) => void
}

interface Touch {
  x: number
  y: number
  at: number
  target: Element
  handle: boolean
  phase: 'undecided' | 'moving' | 'left alone'
  /** Where the layer already was, when caught on its way in or back. */
  from: number
  /** Travel already done when the layer started to follow, which must not make it jump. */
  slack: number
  offset: number
  size: number
  samples: PanSample[]
}

function watch(layer: HTMLElement, options: () => SheetDrag): () => void {
  let touch: Touch | null = null
  const away = () => (options().toward === 'down' || options().toward === 'right' ? 1 : -1)
  const vertical = () => options().toward === 'down' || options().toward === 'up'

  const place = (offset: number) => {
    const shown = offset >= 0 ? offset : rubberBand(offset, touch?.size ?? layer.offsetHeight)
    layer.style.translate = vertical() ? `0 ${shown * away()}px` : `${shown * away()}px 0`
    const scrim = options().scrim?.()
    if (scrim) scrim.style.opacity = String(1 - Math.min(1, Math.max(0, offset / (touch?.size ?? 1))))
  }

  /** Hands the layer over to its stylesheet, from where the finger leaves it. */
  const release = (transition: string) => {
    delete layer.dataset.dragging
    layer.style.transition = transition
    const scrim = options().scrim?.()
    if (scrim) scrim.style.transition = transition.replace('translate', 'opacity')
    return scrim
  }

  const back = () => {
    const scrim = release('translate 380ms var(--sg-ease-sheet)')
    // Read between the two: without a style pass, the browser sees no change to animate.
    void layer.offsetWidth
    layer.style.translate = ''
    if (scrim) scrim.style.opacity = ''
    const done = () => {
      layer.removeEventListener('transitionend', onEnd)
      if (layer.dataset.dragging !== undefined) return
      layer.style.transition = ''
      if (scrim) scrim.style.transition = ''
    }
    const onEnd = (event: TransitionEvent) => { if (event.target === layer) done() }
    layer.addEventListener('transitionend', onEnd)
    setTimeout(done, 450)
  }

  const start = (event: TouchEvent) => {
    if (touch?.phase === 'moving') return
    touch = null
    const point = event.touches[0]
    const target = event.target
    if (!options().enabled || !point || event.touches.length > 1 || !(target instanceof Element)) return
    const handle = target.closest('[data-sheet-handle]') !== null && !target.closest('input, textarea')
    if (!handle && takesGesture(target, layer)) return
    touch = { x: point.clientX, y: point.clientY, at: event.timeStamp, target, handle, phase: 'undecided', from: 0, slack: 0, offset: 0, size: 1, samples: [] }
  }

  const catchLayer = (current: Touch, travel: number) => {
    // Caught on its way in, or on its way back: it goes on from where it is seen.
    const [x = '0', y = '0'] = getComputedStyle(layer).translate.split(' ')
    const seen = Number.parseFloat(vertical() ? y : x)
    for (const animation of layer.getAnimations()) animation.cancel()
    current.size = Math.max(1, vertical() ? layer.offsetHeight : layer.offsetWidth)
    current.from = Number.isFinite(seen) ? seen * away() : 0
    current.slack = travel
    current.phase = 'moving'
    layer.style.transition = 'none'
    layer.dataset.dragging = ''
    const scrim = options().scrim?.()
    if (scrim) {
      for (const animation of scrim.getAnimations()) animation.cancel()
      scrim.style.transition = 'none'
    }
    if (keyboardIsOpen() && layer.contains(document.activeElement)) lowerKeyboard()
    options().onDragging?.(true)
  }

  const move = (event: TouchEvent) => {
    const point = event.touches[0]
    if (!touch || touch.phase === 'left alone' || !point) return
    if (event.touches.length > 1 && touch.phase === 'undecided') { touch.phase = 'left alone'; return }
    const dx = point.clientX - touch.x
    const dy = point.clientY - touch.y
    const travel = (vertical() ? dy : dx) * away()
    if (touch.phase === 'undecided') {
      // Another way out of the same layer has already taken the finger (a notification has three).
      if (layer.dataset.dragging !== undefined) { touch.phase = 'left alone'; return }
      const across = Math.abs(vertical() ? dx : dy)
      if (travel <= 0 || across > travel) {
        // Back toward its place from a handle, the layer resists rather than ignoring the finger.
        if (Math.max(Math.abs(travel), across) < SLOP_PX) return
        if (!touch.handle || across > Math.abs(travel)) { touch.phase = 'left alone'; return }
      }
      // Past the long press, the finger carries the row it holds (lib/drag-sensors.ts).
      const held = event.timeStamp - touch.at >= LONG_PRESS_MS && touch.target.closest('[aria-roledescription="sortable"], [aria-roledescription="draggable"]')
      if (!event.cancelable || held || (!touch.handle && scrolls(touch.target, layer, options().toward))) {
        touch.phase = 'left alone'
        return
      }
      event.preventDefault()
      if (Math.abs(travel) < SLOP_PX) return
      catchLayer(touch, travel)
    }
    if (event.cancelable) event.preventDefault()
    touch.offset = touch.from + travel - touch.slack
    touch.samples.push({ x: travel, y: 0, t: event.timeStamp })
    if (touch.samples.length > 24) touch.samples.shift()
    place(touch.offset)
  }

  const end = (event: TouchEvent) => {
    const held = touch
    if (!held || event.touches.length > 0) return
    touch = null
    if (held.phase !== 'moving') return
    options().onDragging?.(false)
    const speed = releaseVelocity(held.samples, event.timeStamp).x
    if (event.type === 'touchcancel' || !leaves(held.offset, speed, held.size)) return back()
    const time = exitTime(held.size - held.offset, speed)
    // Read by the exit of a layer that is removed on closing (lib/overlay-exit.ts).
    const both = [layer, options().scrim?.()]
    for (const node of both) node?.style.setProperty('--sg-exit-time', `${time}ms`)
    if (options().onDismiss() === false) {
      for (const node of both) node?.style.removeProperty('--sg-exit-time')
      return back()
    }
    if (!options().stays) {
      // It leaves with the next render, and its exit starts from here. Still there after that, its
      // owner refused to close it.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!layer.isConnected || touch) return
        for (const node of both) node?.style.removeProperty('--sg-exit-time')
        back()
      }))
      return
    }
    // Goes on at the finger's speed, then follows its own classes again.
    const scrim = release(`translate ${time}ms cubic-bezier(0.2, 0.7, 0.4, 1)`)
    void layer.offsetWidth
    layer.style.translate = vertical() ? `0 ${away() * 100}%` : `${away() * 100}% 0`
    if (scrim) scrim.style.opacity = '0'
    setTimeout(() => {
      for (const node of both) node?.style.removeProperty('--sg-exit-time')
      layer.style.transition = ''
      layer.style.translate = ''
      if (scrim) scrim.style.transition = scrim.style.opacity = ''
    }, time + 40)
  }

  layer.addEventListener('touchstart', start, { passive: true })
  layer.addEventListener('touchmove', move, { passive: false })
  layer.addEventListener('touchend', end)
  layer.addEventListener('touchcancel', end)
  return () => {
    layer.removeEventListener('touchstart', start)
    layer.removeEventListener('touchmove', move)
    layer.removeEventListener('touchend', end)
    layer.removeEventListener('touchcancel', end)
  }
}

/** Lets a finger push `ref` away. The element must be mounted with the component that calls this. */
export function useSheetDrag(ref: RefObject<HTMLElement | null>, options: SheetDrag): void {
  const latest = useRef(options)
  useEffect(() => { latest.current = options })
  useEffect(() => {
    if (!ref.current) return
    return watch(ref.current, () => latest.current)
  }, [ref])
}

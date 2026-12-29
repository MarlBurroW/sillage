import { haptic } from './haptics'

/**
 * One long press for the whole app. A finger that rests opens the menu of what it holds, or shows
 * the name of an icon; drag-and-drop starts from the same moment (lib/drag-sensors.ts), so a held
 * row never does one thing or the other depending on which timer wins.
 *
 * iOS raises no `contextmenu` event and Radix waits 700 ms without any tolerance for a trembling
 * finger: this sends the event itself. Android raises its own, which counts as the same press.
 */

/** Long enough that a calm tap stays a tap, short enough to feel answered (iOS: about 500 ms). */
export const LONG_PRESS_MS = 450
/** How far a resting finger may tremble. Beyond, the gesture belongs to the scroller. */
export const LONG_PRESS_SLOP_PX = 10

/** Set by components/ui/ContextMenu.tsx on what opens a menu when held. */
const MENU_HOST = '[data-long-press]'
/** Set by components/ui/Tooltip.tsx on controls that say their name when held. */
const NAME_HOST = '[data-hold-name]'
/** Text the finger selects, and surfaces with a long press of their own: nothing here answers for them. */
const NATIVE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .sg-terminal, .sg-reading, .cm-editor, [data-selectable]'

interface Follower {
  /** The press is recognised: a move now carries what the finger holds. */
  held: () => void
  /** The finger scrolls or left before that. */
  lost: () => void
}

interface Press {
  pointerId: number
  target: Element
  x: number
  y: number
  timer: number
  held: boolean
  /** Something answered: the click that ends the press must not act as well. */
  answered: boolean
  followers: Set<Follower>
}

let press: Press | null = null

/** The name on show under a held finger, and where its control sits. */
export interface HeldName {
  label: string
  box: DOMRect
}
let heldName: HeldName | null = null
const nameListeners = new Set<() => void>()
export const subscribeHeldName = (listener: () => void) => {
  nameListeners.add(listener)
  return () => { nameListeners.delete(listener) }
}
export const getHeldName = () => heldName

function showName(next: HeldName | null): void {
  if (next === heldName) return
  heldName = next
  for (const listener of nameListeners) listener()
}

/** Inside a message, what a held finger asks something else of: an address or an image has the system's preview. */
const WITHIN_TEXT = 'a[target="_blank"], button:not(.sg-file, .sg-card-ref), summary, img, video, audio'

/**
 * The nearest host above `target`, unless selectable text sits between the two. A message is the
 * text itself: held as a whole, its menu offers to select it.
 */
function hostOf(target: Element, selector: string): Element | null {
  const host = target.closest(selector)
  const native = target.closest(NATIVE)
  if (host?.getAttribute('data-long-press') === 'text') {
    const within = target.closest(WITHIN_TEXT)
    if (within && host.contains(within)) return null
    if (native?.matches('.sg-reading')) return host
  }
  return host && native && host.contains(native) ? null : host
}

/** Words a sighted reader sees in it. Those kept for a screen reader do not count, nor the label a narrow bar leaves out. */
function saysWords(host: Element): boolean {
  const texts = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const { data, parentElement } = texts.currentNode as Text
    // A figure beside an icon does not name it.
    if (/\p{L}/u.test(data) && parentElement && isDrawn(parentElement, host)) return true
  }
  return false
}

function isDrawn(words: Element, host: Element): boolean {
  if (!words.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
  // Cut down to a pixel by whatever holds it, it is there for a screen reader alone.
  for (let box: Element | null = words; box && box !== host; box = box.parentElement) {
    const { width, height } = box.getBoundingClientRect()
    if ((width <= 1 || height <= 1) && getComputedStyle(box).display !== 'contents') return false
  }
  return true
}

/**
 * What the held control is called, or null when it already says it in words. On anything else than
 * a control the label is an explanation, worth showing whatever the text; unless a finger held
 * there selects that text.
 */
function nameOf(target: Element): HeldName | null {
  const host = hostOf(target, NAME_HOST)
  const label = host?.getAttribute('data-hold-name')
  if (!host || !label) return null
  if (host.matches('button, a, summary, [role]:not([role="img"])') ? saysWords(host) : host.closest(NATIVE)) return null
  return { label, box: host.getBoundingClientRect() }
}

const longPressEvents = new WeakSet<Event>()
/** Whether this `contextmenu` comes from a held finger rather than a right click or a « … » button. */
export const fromLongPress = (event: Event) => longPressEvents.has(event)
/** A « … » button under a finger opens the menu the hold opens: beside the item, and closed by Back. */
export const asLongPress = (event: Event): Event => {
  longPressEvents.add(event)
  return event
}

function hold(current: Press): void {
  current.held = true
  if (hostOf(current.target, MENU_HOST)) {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: current.x, clientY: current.y, button: 2 })
    longPressEvents.add(event)
    current.answered = !current.target.dispatchEvent(event)
  } else {
    const name = nameOf(current.target)
    current.answered = name !== null
    showName(name)
  }
  if (current.answered) haptic('select')
  for (const follower of current.followers) follower.held()
}

function release(): void {
  if (!press) return
  const ended = press
  press = null
  window.clearTimeout(ended.timer)
  showName(null)
  if (ended.answered) swallowNextClick()
  if (!ended.held) for (const follower of ended.followers) follower.lost()
}

/** Follows the press that has just started, until the returned function is called. Null when no finger is down. */
export function followPress(follower: Follower): (() => void) | null {
  const current = press
  if (!current || current.held) return null
  current.followers.add(follower)
  return () => { current.followers.delete(follower) }
}

/** An open menu leaves when the finger that opened it starts to carry the row away. */
const openMenus = new Set<() => void>()
export function closeWhenCarried(close: () => void): () => void {
  openMenus.add(close)
  return () => { openMenus.delete(close) }
}
export function carryHeldItem(): void {
  for (const close of openMenus) close()
}

let stopSwallowing: (() => void) | null = null
/**
 * Drops the click that ends a drag or a held press. iOS makes that click in another process and
 * may deliver it well after the finger lifted; missed here, it reached the browser alone, which
 * followed the link itself and loaded the whole app again. So it is awaited for a while, and the
 * next finger or button down ends the wait: a real tap is never lost.
 */
export function swallowNextClick(): void {
  stopSwallowing?.()
  const capture = { capture: true }
  const swallow = (event: MouseEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    stop()
  }
  const stop = () => {
    window.clearTimeout(timer)
    window.removeEventListener('click', swallow, capture)
    window.removeEventListener('pointerdown', stop, capture)
    if (stopSwallowing === stop) stopSwallowing = null
  }
  const timer = window.setTimeout(stop, 400)
  window.addEventListener('click', swallow, capture)
  window.addEventListener('pointerdown', stop, capture)
  stopSwallowing = stop
}

/**
 * For `onPointerDownOutside` of a menu: a tap beside it closes it and does nothing else. Radix lets
 * the page answer again as soon as the finger lands, so the row under it took the click.
 */
export function onlyCloses(event: { detail: { originalEvent: PointerEvent } }): void {
  if (event.detail.originalEvent.pointerType !== 'mouse') swallowNextClick()
}

let installed = false
/** Once, at startup. Every listener is passive: nothing here can delay a scroll. */
export function installLongPress(): void {
  if (installed) return
  installed = true
  const options = { capture: true, passive: true }

  window.addEventListener('pointerdown', (event) => {
    // A second finger makes it another gesture.
    release()
    if (event.pointerType === 'mouse' || !event.isPrimary || !(event.target instanceof Element)) return
    const current: Press = {
      pointerId: event.pointerId, target: event.target, x: event.clientX, y: event.clientY,
      timer: window.setTimeout(() => hold(current), LONG_PRESS_MS), held: false, answered: false, followers: new Set(),
    }
    press = current
  }, options)

  window.addEventListener('pointermove', (event) => {
    if (!press || event.pointerId !== press.pointerId) return
    if (!press.held) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_SLOP_PX) release()
      return
    }
    // Sliding along a toolbar names each icon in turn.
    if (!heldName) return
    const under = document.elementFromPoint(event.clientX, event.clientY)
    const next = under ? nameOf(under) : null
    if (next && next.label !== heldName.label) showName(next)
  }, options)

  window.addEventListener('pointerup', release, options)
  window.addEventListener('pointercancel', release, options)

  // Android's own long press. Before ours, it is the press; after, the menu is already there.
  window.addEventListener('contextmenu', (event) => {
    if (!event.isTrusted || !press) return
    if (!press.held) {
      window.clearTimeout(press.timer)
      if (hostOf(press.target, MENU_HOST)) {
        press.held = press.answered = true
        longPressEvents.add(event)
        for (const follower of press.followers) follower.held()
        return
      }
      hold(press)
    }
    if (!press.answered) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }, true)

  // iOS only applies :active where something above listens for touches.
  document.addEventListener('touchstart', () => {}, options)
}

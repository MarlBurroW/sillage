import { useCallback, useEffect, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from 'react'
import { modPressed } from './keys'
import { KEYBOARD_MIN_PX, lostHeight, lowersKeyboard, stripUnderPage, type Heights } from './keyboard-geometry'
import { PHONE_LAYOUT } from './phone-layout'

export { PHONE_LAYOUT }

/**
 * The on-screen keyboard and the height of the app above it, measured in one place.
 *
 * On the root, for CSS. Written when the keyboard opens, closes or changes height, never while it
 * moves: each write restyles the whole page.
 * - `data-keyboard="open"`: the keyboard is up, or on its way. The `kb:` variant reads it.
 * - `data-cramped`: it leaves little to see, on any phone and on a tablet held sideways. The
 *   `cramped:` variant and `.keyboard-fold` read it.
 * - `--sg-app-height`: the height left above it. Absent at rest, where `100dvh` is right.
 * - `--sg-keyboard`: from the page's bottom to the app's, so that `bottom: var(--sg-keyboard)` rests
 *   on the keyboard. For `bottom` alone: a percentage, which stands for the page as the browser
 *   lays it out. One that shortens the page itself does so a moment after the app moved, and says it
 *   later still: a length read here would leave every layer a keyboard too high or too low meanwhile.
 * - `--sg-viewport-top`: how far iOS slid the page behind it, 0 almost always.
 * - `data-keyboard-moving`: the time of the movement, for what must be clipped meanwhile.
 *
 * `.app-layer` goes to its new height with the keyboard's own movement, and what it holds follows by
 * ordinary layout: a scroller gets shorter or taller from its bottom edge, frame after frame, and
 * keeps its place or its end by watching its own box.
 */

/** The keyboard's own movement, in step with `--sg-keyboard-time` and `--sg-keyboard-ease` (index.css). */
export const KEYBOARD_MOVE = { duration: 250, easing: 'cubic-bezier(0.38, 0.7, 0.125, 1)' }
/** Longest wait for the browser to confirm a keyboard that was expected to come or to go. */
const CONFIRM_MS = 700
const HEIGHTS_KEY = 'sillage.keyboard'
/** Room left between a field and the edge of its list, above the keyboard, whose frame counts too. */
export const FIELD_MARGIN_PX = 28
/** With less than this above it, a tablet's keyboard folds the same rows as a phone's. */
const CRAMPED_PX = 480

/**
 * `opening` and `closing` are expected, not measured yet: iOS only gives the new height once its
 * keyboard has finished moving, when following it would come too late.
 */
type Phase = 'closed' | 'opening' | 'open' | 'closing'

let phase: Phase = 'closed'
const listeners = new Set<() => void>()

function enter(next: Phase): void {
  const before = keyboardIsOpen()
  phase = next
  if (keyboardIsOpen() !== before) for (const listener of listeners) listener()
}

/** For event handlers; a component that renders something else uses `useKeyboardOpen`. */
export function keyboardIsOpen(): boolean {
  return phase === 'opening' || phase === 'open'
}

/**
 * Changes only when the keyboard opens or closes, never while it moves. It is the one on the
 * screen: false with a keyboard case, whose Return key is a computer's.
 */
export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    keyboardIsOpen,
    () => false,
  )
}

/** Puts the keyboard away, as a tap on the page or a downward drag does in a native app. */
export function lowerKeyboard(): void {
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur()
}

/**
 * `onMouseDown` of a button used while typing: pressing it leaves the keyboard up and the caret in
 * its place. Without a keyboard on the screen, focus moves as usual.
 */
export function keepTyping(event: MouseEvent): void {
  if (keyboardIsOpen()) event.preventDefault()
}

/**
 * The Return key of a message field: it sends from a computer's keyboard, with Shift+Return for a
 * new line. On a phone it only makes new lines, as in every app for writing at length: the button
 * sends, and nobody posts half a message. Shift says nothing there: iOS reports it on Return
 * whenever the next letter would be a capital.
 */
export function returnSends(event: ReactKeyboardEvent): boolean {
  return event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !keyboardIsOpen()
}

/**
 * The same for words other people read at once, on GitHub: there is no taking them back, so Return
 * alone makes a new line and sending asks for Ctrl or Cmd with it.
 */
export function returnPublishes(event: ReactKeyboardEvent): boolean {
  return event.key === 'Enter' && modPressed(event) && !event.nativeEvent.isComposing
}

const PICKED_NOT_TYPED = new Set(['button', 'checkbox', 'color', 'date', 'datetime-local', 'file', 'hidden', 'image', 'month', 'radio', 'range', 'reset', 'submit', 'time', 'week'])

export function takesText(node: EventTarget | null): node is HTMLElement {
  if (node instanceof HTMLInputElement) return !PICKED_NOT_TYPED.has(node.type)
  return node instanceof HTMLTextAreaElement || (node instanceof HTMLElement && node.isContentEditable)
}

/** The fields of a framed page cannot be seen from here: any may be the one being typed in. */
const typing = () => takesText(document.activeElement) || document.activeElement instanceof HTMLIFrameElement

/** Where a tap means something of its own, unlike one on the page's background. */
const CONTROLS = 'a, button, input, textarea, select, label, summary, video, audio, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [role="option"], [role^="menuitem"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

/**
 * Heights of this device's keyboards in pixels, by kind of field and by way of holding the screen.
 * `absent` is set once one was expected and none came: a keyboard case, most likely.
 */
type KnownHeights = Record<string, number>

function readHeights(): KnownHeights {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(HEIGHTS_KEY) ?? '{}')
    return stored !== null && typeof stored === 'object' ? stored as KnownHeights : {}
  } catch {
    return {}
  }
}

function writeHeights(known: KnownHeights): void {
  try {
    localStorage.setItem(HEIGHTS_KEY, JSON.stringify(known))
  } catch {
    /* Refused storage: known until the page closes. */
  }
}

/** Mounted once by whatever fills the screen with an `.app-layer`: the app's shell, the first run, sign-in. */
export function useVisualViewport(): void {
  useEffect(followKeyboard, [])
}

function followKeyboard(): (() => void) | undefined {
  const viewport = window.visualViewport
  if (!viewport) return
  const root = document.documentElement
  const touch = matchMedia('(pointer: coarse)')
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const standalone = matchMedia('(display-mode: standalone)')
  const phone = matchMedia(PHONE_LAYOUT)

  /** Without a keyboard, for each width of the screen: turning a phone brings another pair. */
  const rests = new Map<number, Heights & { app: number }>()
  let known = readHeights()
  /** Height given to the app; null at rest, where it is the page's own. */
  let appHeight: number | null = null
  let movement: Animation[] | null = null
  let confirming: ReturnType<typeof setTimeout> | undefined
  let settling: ReturnType<typeof setTimeout> | undefined
  let sliding: ReturnType<typeof setTimeout> | undefined

  const layers = () => [...document.querySelectorAll<HTMLElement>('.app-layer')]
  const rest = () => rests.get(window.innerWidth)
  // `innerHeight` may follow the keyboard on iOS while the fixed layer keeps the size of the page.
  const heights = (): Heights => ({ page: Math.max(root.clientHeight, window.innerHeight), visible: viewport.height })
  const lost = () => lostHeight(heights(), rest(), touch.matches)
  /** Not the media query: with its keyboard open, an upright phone may be wider than its page. */
  const sideways = () => window.innerWidth > (rest() ?? heights()).page
  const orientation = () => sideways() ? 'landscape' : 'portrait'
  const kindOf = (field: HTMLElement) =>
    [orientation(), field.inputMode || (field instanceof HTMLInputElement ? field.type : 'text'), field.getAttribute('autocorrect') ?? ''].join(' ').trim()

  const publish = (name: string, value: number | string | null) => {
    const written = typeof value === 'number' ? `${value}px` : value
    if (written === null) root.style.removeProperty(name)
    else if (root.style.getPropertyValue(name) !== written) root.style.setProperty(name, written)
  }

  const recordRest = () => {
    rests.set(window.innerWidth, { ...heights(), app: window.innerHeight })
    // Only once installed: a browser misses as many pixels with its bars unfolded, and the page
    // would then lie under them.
    if (standalone.matches) publish('--sg-viewport-gap', stripUnderPage({ screen, page: window.innerHeight, landscape: sideways(), topInset: topInset() }))
  }

  /** From wherever a movement under way has brought it. */
  const resizeApp = (next: number) => {
    const bar = Number.parseFloat(getComputedStyle(root).getPropertyValue('--sg-window-bar')) || 0
    const moving = layers()
    const current = movement && moving[0] ? moving[0].getBoundingClientRect().height + bar : appHeight ?? rest()?.app
    appHeight = next
    publish('--sg-app-height', next)
    const previous = movement
    movement = null
    if (current !== undefined && Math.abs(current - next) >= 1 && !still.matches) {
      const own = moving.map((layer) => layer.animate([{ height: `${current - bar}px` }, { height: `${next - bar}px` }], KEYBOARD_MOVE))
      movement = own
      root.dataset.keyboardMoving = ''
      // Settled either way: a layer that leaves the page never finishes its own.
      void Promise.allSettled(own.map((animation) => animation.finished)).then(() => {
        if (movement === own) endMovement()
      })
    } else endMovement()
    // After the new one took over: measured in between, the scroller would lose its place.
    for (const animation of previous ?? []) animation.cancel()
  }
  const endMovement = () => {
    movement = null
    delete root.dataset.keyboardMoving
  }

  const publishPlace = (top = Math.max(0, Math.round(viewport.offsetTop))) => {
    if (appHeight === null) return
    publish('--sg-viewport-top', top > 0 ? top : null)
    publish('--sg-keyboard', `calc(100% - ${Math.round(appHeight + top)}px)`)
  }

  const raise = (next: 'opening' | 'open', height: number) => {
    clearTimeout(confirming)
    const moves = height !== appHeight
    if (!keyboardIsOpen()) listenForDismissal()
    if (moves) resizeApp(height)
    // iOS says it again for every pixel the page slides: `followSlide` answers that.
    if (moves || !keyboardIsOpen()) {
      root.dataset.keyboard = 'open'
      root.toggleAttribute('data-cramped', phone.matches || height < CRAMPED_PX)
      publishPlace()
    }
    enter(next)
    if (moves) carryField()
  }

  /**
   * A field low in a list rides up on the edge of the keyboard, the list with it. Browsers bring it
   * back into view once all has settled, or slide a page that no longer has anything to slide.
   */
  const carryField = () => {
    const field = document.activeElement
    if (!takesText(field)) return
    let list = field.parentElement
    const scrolls = (node: Element) => /auto|scroll/.test(getComputedStyle(node).overflowY)
    while (list && !list.matches('.app-layer') && !scrolls(list)) list = list.parentElement
    // A thread sees to its own fields (lib/use-thread-scroll.ts).
    if (!list?.closest('.app-layer') || !scrolls(list) || list.hasAttribute('data-thread-scroller')) return
    const [box, own] = [list, field]
    const step = () => {
      if (!keyboardIsOpen() || document.activeElement !== own) return
      const [frame, seen] = [box.getBoundingClientRect(), own.getBoundingClientRect()]
      const hidden = Math.min(seen.bottom + FIELD_MARGIN_PX - frame.bottom, seen.top - FIELD_MARGIN_PX - frame.top)
      if (hidden > 0) box.scrollTop += hidden
      if (movement) requestAnimationFrame(step)
    }
    step()
  }

  const lower = () => {
    clearTimeout(confirming)
    stopDismissal()
    resizeApp((rest() ?? { app: heights().page }).app)
    delete root.dataset.keyboard
    delete root.dataset.cramped
    publishPlace(0)
    enter('closing')
    if (lost() < KEYBOARD_MIN_PX) finish()
    else confirming = setTimeout(finish, CONFIRM_MS)
  }

  /** The keyboard is down: the page has its height back, and the app is the page's again. */
  const finish = () => {
    clearTimeout(confirming)
    clearTimeout(sliding)
    enter('closed')
    appHeight = null
    publish('--sg-app-height', null)
    publish('--sg-keyboard', null)
    for (const layer of layers()) layer.style.top = ''
    realign()
    if (!typing()) recordRest()
  }

  /**
   * Closing the keyboard can leave the visual viewport offset inside the layout viewport: installed
   * iPadOS does not always reset it or emit `resize`/`scroll`. The fixed layer redraws correctly,
   * but WebKit retains old touch regions until the next scroll, leaving the composer and thread
   * bottom unresponsive. Resetting document scroll realigns both viewports and forces hit-region
   * recalculation. With no offset, this is a no-op.
   */
  const realign = () => window.scrollTo(0, 0)

  const remember = () => {
    const field = document.activeElement
    if (!touch.matches || !takesText(field)) return
    const next: KnownHeights = { ...known, [kindOf(field)]: lost(), [orientation()]: lost() }
    delete next['absent']
    if (JSON.stringify(next) === JSON.stringify(known)) return
    known = next
    writeHeights(known)
  }

  const confirmUp = () => {
    if (!typing() || lost() < KEYBOARD_MIN_PX) { lower(); return }
    remember()
    raise('open', viewport.height)
  }

  /** A height changed: a keyboard came, left or changed, or it was something else. */
  const measure = () => {
    // Enlarged with two fingers, the page shows as little of itself as above a keyboard.
    if (viewport.scale > 1.01) return
    if (typing() && lost() >= KEYBOARD_MIN_PX) {
      // Some browsers tell each step of the rise: the place given stands until the last one.
      if (phase === 'opening' && appHeight !== null && viewport.height > appHeight + 1) {
        clearTimeout(confirming)
        confirming = setTimeout(confirmUp, 150)
      } else confirmUp()
      followSlide()
    } else if (phase === 'open') lower()
    else if (phase === 'closing') {
      if (lost() < KEYBOARD_MIN_PX) finish()
    } else if (phase === 'closed' && (!typing() || (rest() && lost() === 0))) recordRest()
  }

  /**
   * iOS slides the page behind the keyboard to show the field, and a finger can drag it further.
   * The app stays where the eye sees it. Each layer is moved by itself: a variable on the root
   * would restyle the whole page for every pixel, so it only gets the final place.
   */
  const followSlide = () => {
    if (phase === 'closed' || viewport.scale > 1.01) return
    const top = Math.max(0, viewport.offsetTop)
    for (const layer of layers()) layer.style.top = top > 0 ? `calc(${top}px + var(--sg-window-bar, 0px))` : ''
    clearTimeout(sliding)
    sliding = setTimeout(() => {
      if (!keyboardIsOpen()) return
      publishPlace()
      // The app fits above the keyboard already: there is nothing to look for behind it.
      if (viewport.offsetTop > 0 && !touching) realign()
    }, 120)
  }

  /** Last thing a finger touched. iOS raises its keyboard for a field asked for by hand, no other. */
  let touched: { target: Node; at: number } | null = null
  let touching = false
  let byHand = false
  const onTouchStart = (event: TouchEvent) => {
    touching = true
    touched = { target: event.target as Node, at: event.timeStamp }
    // The field left the page with the keyboard still up, which no event tells.
    if (keyboardIsOpen() && !typing()) lower()
  }
  const onTouchEnd = (event: TouchEvent) => {
    touching = event.touches.length > 0
    if (touched) touched.at = event.timeStamp
  }
  /** For as long as the browser holds this tap to be the cause of what the code does. */
  const onClick = () => {
    byHand = touched !== null && performance.now() - touched.at < 1000
    setTimeout(() => { byHand = false }, 0)
  }

  const onFocusIn = (event: FocusEvent) => {
    const field = event.target
    if (keyboardIsOpen() || !touch.matches || !takesText(field)) return
    if (field.inputMode === 'none' || field.matches(':disabled, :read-only') || known['absent']) return
    const tapped = touched !== null && event.timeStamp - touched.at < 1000
      && (field.contains(touched.target) || field.closest('label')?.contains(touched.target) === true)
    // On its way down for the field before, it only has to turn back.
    if (!tapped && !byHand && phase !== 'closing') return
    const resting = rest()
    const height = known[kindOf(field)] ?? known[orientation()]
    if (!resting || !height || height > resting.visible - KEYBOARD_MIN_PX / 2) return
    raise('opening', resting.visible - height)
    confirming = setTimeout(() => {
      if (tapped && lost() < KEYBOARD_MIN_PX) {
        known = { ...known, absent: 1 }
        writeHeights(known)
      }
      confirmUp()
    }, CONFIRM_MS)
  }

  const onFocusOut = (event: FocusEvent) => {
    if (keyboardIsOpen()) {
      // The next field may take the focus within the same gesture.
      if (!takesText(event.relatedTarget)) setTimeout(() => { if (keyboardIsOpen() && !typing()) lower() }, 0)
      return
    }
    // A keyboard that was never recognized leaves the same way: measure once it has had time to.
    clearTimeout(settling)
    settling = setTimeout(() => {
      if (typing() || phase !== 'closed') return
      measure()
      realign()
    }, 350)
  }

  /** Lists that put the keyboard away when pulled down or tapped beside their content. */
  let finger: { x: number; y: number; at: number; region: Element; onControl: boolean } | null = null
  const onRegionTouch = (event: TouchEvent) => {
    const [point] = event.touches
    const target = event.target as Element
    const region = event.touches.length === 1 ? target.closest('[data-lowers-keyboard]') : null
    finger = point && region ? { x: point.clientX, y: point.clientY, at: event.timeStamp, region, onControl: target.closest(CONTROLS) !== null } : null
  }
  // As the finger leaves rather than while it drags: the list would change height under it.
  const onRegionRelease = (event: TouchEvent) => {
    const [point] = event.changedTouches
    if (!finger || !point) return
    const { x, y, at, region, onControl } = finger
    finger = null
    const selection = getSelection()
    if (selection && !selection.isCollapsed && region.contains(selection.anchorNode)) return
    if (lowersKeyboard({ dx: point.clientX - x, dy: point.clientY - y, ms: event.timeStamp - at, onControl })) lowerKeyboard()
  }
  /** The Search key is done once the results are there: it uncovers them. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented || !(event.target instanceof HTMLInputElement)) return
    if (event.target.type === 'search' || event.target.enterKeyHint === 'search') lowerKeyboard()
  }
  const listenForDismissal = () => {
    document.addEventListener('touchstart', onRegionTouch, { passive: true })
    document.addEventListener('touchend', onRegionRelease, { passive: true })
    document.addEventListener('keydown', onKeyDown)
  }
  const stopDismissal = () => {
    finger = null
    document.removeEventListener('touchstart', onRegionTouch)
    document.removeEventListener('touchend', onRegionRelease)
    document.removeEventListener('keydown', onKeyDown)
  }

  // A field may already be typed in, its keyboard up: nothing at rest to record then.
  if (!typing()) recordRest()
  measure()
  const seen = { capture: true, passive: true }
  viewport.addEventListener('resize', measure)
  viewport.addEventListener('scroll', followSlide)
  window.addEventListener('orientationchange', measure)
  document.addEventListener('focusin', onFocusIn)
  document.addEventListener('focusout', onFocusOut)
  document.addEventListener('touchstart', onTouchStart, seen)
  document.addEventListener('touchend', onTouchEnd, seen)
  document.addEventListener('touchcancel', onTouchEnd, seen)
  document.addEventListener('click', onClick, seen)

  return () => {
    for (const timer of [confirming, settling, sliding]) clearTimeout(timer)
    viewport.removeEventListener('resize', measure)
    viewport.removeEventListener('scroll', followSlide)
    window.removeEventListener('orientationchange', measure)
    document.removeEventListener('focusin', onFocusIn)
    document.removeEventListener('focusout', onFocusOut)
    document.removeEventListener('touchstart', onTouchStart, seen)
    document.removeEventListener('touchend', onTouchEnd, seen)
    document.removeEventListener('touchcancel', onTouchEnd, seen)
    document.removeEventListener('click', onClick, seen)
    stopDismissal()
    for (const animation of movement ?? []) animation.cancel()
    endMovement()
    if (phase !== 'closed') finish()
    delete root.dataset.keyboard
    delete root.dataset.cramped
    for (const name of ['--sg-viewport-gap', '--sg-keyboard', '--sg-viewport-top']) publish(name, null)
  }
}

/** `env()` is only readable once laid out. */
function topInset(): number {
  const probe = document.createElement('div')
  probe.style.cssText = 'position: fixed; visibility: hidden; padding-top: env(safe-area-inset-top, 0px)'
  document.body.append(probe)
  const inset = Number.parseFloat(getComputedStyle(probe).paddingTop) || 0
  probe.remove()
  return inset
}

/** One list per query, kept: components read them at every render, and parsing costs more than that. */
const mediaLists = new Map<string, MediaQueryList>()
function mediaList(query: string): MediaQueryList {
  let list = mediaLists.get(query)
  if (!list) mediaLists.set(query, list = window.matchMedia(query))
  return list
}

/**
 * Track a media query. Needed where a `hidden` class is insufficient: CSS-hidden elements remain
 * mounted, and mounted redirects still execute. Settings use this because their list occupies the
 * whole page on touch screens and a column elsewhere.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = mediaList(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )

  return useSyncExternalStore(
    subscribe,
    () => mediaList(query).matches,
    // There is no server rendering here, but `useSyncExternalStore` requires a snapshot.
    () => false,
  )
}

export function usePhoneLayout(): boolean {
  return useMediaQuery(PHONE_LAYOUT)
}

/** Each part of the page hears of the change on its own, and a window draws what it holds one pass later still. */
const LAYOUT_CHANGE_MS = 100
/** Longest that anything of the page is still on its way after that. */
export const LAYOUT_REST_MS = 1_000
let settled: boolean | undefined
let settling: ReturnType<typeof setTimeout> | undefined

/** Whether the page is going from the phone layout to the other, or back: parts of it stand in either. */
export function layoutChanging(): boolean {
  const list = mediaList(PHONE_LAYOUT)
  if (settled === undefined) {
    settled = list.matches
    list.addEventListener('change', () => {
      clearTimeout(settling)
      const mine: ReturnType<typeof setTimeout> = setTimeout(() => {
        // On a slow machine the passes that remain take longer than that: they are done once it has nothing left to do.
        const end = () => { if (settling === mine) { settling = undefined; settled = list.matches } }
        if (typeof requestIdleCallback === 'function') requestIdleCallback(end, { timeout: LAYOUT_REST_MS })
        else setTimeout(end, LAYOUT_CHANGE_MS)
      }, LAYOUT_CHANGE_MS)
      settling = mine
    })
  }
  // The second half for who is told before the listener above.
  return settling !== undefined || list.matches !== settled
}

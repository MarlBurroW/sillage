import { flushSync } from 'react-dom'
import { depthOf, isRoot } from './back-target'
import { PHONE_LAYOUT } from './viewport'

/**
 * Pages of a phone slide: one opened from a list comes in from the right, one left goes back there
 * (styles/phone-nav.css has the movement). The browser moves pictures of them, so nothing in the pages
 * takes part; and while it draws the first picture the screen is still, so a page that is not there
 * in a moment is shown as it comes, without the movement.
 *
 * Only for what a finger taps: the edge swipe of iOS moves the pages itself.
 */

export type Motion = 'push' | 'pop'

/** Past this, a still screen is felt as a delay. */
const WAIT_MS = 100

/** Set by the chevron: it was tapped, whichever way it goes back. */
let asked = false
export function slideNext(): void {
  asked = true
}

type Action = 'PUSH' | 'POP' | 'REPLACE'

/** `by`: how the page changed, and for a step of the history whether the browser has already moved the pages. */
export function motionBetween(from: string, to: string, by: { action: Action; tapped: boolean; moved?: boolean }): Motion | null {
  if (![from, to].every((path) => isRoot(path) || depthOf(path) > 0)) return null
  // From one session to the next, or one root to the next: neither is deeper, and nothing slides.
  const step = depthOf(to) - depthOf(from)
  if (step === 0) return null
  if (by.action === 'PUSH') return step > 0 && by.tapped ? 'push' : null
  if (step > 0) return null
  if (by.action === 'REPLACE') return by.tapped ? 'pop' : null
  // A button of the browser says it moved nothing; one that says nothing may have.
  return by.moved === false || (by.tapped && !by.moved) ? 'pop' : null
}

/** Whether pages may slide at all, right now. */
function canSlide(): boolean {
  return 'startViewTransition' in document
    && document.visibilityState === 'visible'
    && window.matchMedia(PHONE_LAYOUT).matches
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // A window or a menu on its way out would slide with the page it covers.
    && !document.querySelector('[role=dialog][data-state=open], [role=menu][data-state=open], [data-leaving]')
}

export function takeMotion(from: string, to: string, by: { action: Action; moved?: boolean }): Motion | null {
  const chevron = asked
  asked = false
  const tapped = chevron || (by.action === 'PUSH' && (navigator.userActivation?.isActive ?? true))
  const motion = motionBetween(from, to, { ...by, tapped })
  return motion && canSlide() ? motion : null
}

let running: ViewTransition | null = null

/**
 * The pictures take no press, and the pages under them neither: a finger that moves on before they
 * have settled ends the slide, and its tap lands on the page it aims at.
 */
const letThrough = () => running?.skipTransition()

/** Shows the next page with `motion`; `commit` renders it. */
export function slide(motion: Motion, commit: () => void): void {
  running?.skipTransition()
  const start = performance.now()
  const root = document.documentElement
  const transition = running = document.startViewTransition(() => {
    flushSync(commit)
    if (performance.now() - start > WAIT_MS) transition.skipTransition()
  })
  root.dataset.pageMotion = motion
  window.addEventListener('pointerdown', letThrough, { capture: true, passive: true })
  // Skipped: said by a rejection.
  transition.ready.catch(() => {})
  void transition.finished.catch(() => {}).finally(() => {
    if (running !== transition) return
    running = null
    delete root.dataset.pageMotion
    window.removeEventListener('pointerdown', letThrough, { capture: true })
  })
}

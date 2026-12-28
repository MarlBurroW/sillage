import { useCallback, useLayoutEffect, type RefCallback, type RefObject } from 'react'
import { giveFocus } from './focus-ring'
import { picture } from './overlay-exit'
import { isNavColumnFolded, setNavColumnFolded } from './sidebar'

/**
 * The column beside the rail comes and goes with the page following it. The layout takes its final
 * widths at once, so a long thread wraps once, then what moved is drawn from where it was: only
 * `transform` runs, which costs the page nothing.
 */

const MOVE: KeyframeAnimationOptions = { duration: 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
/** Without movement, it appears and leaves where it stands. */
const FADE_MS = 110

/** What is on the screen; `isNavColumnFolded` is what was asked. They differ for as long as React takes to draw it. */
let shownFolded = isNavColumnFolded()

/** Called by whoever holds the column, above it: its effect runs once the column's ref has read `shownFolded`. */
export function useColumnShown(folded: boolean): void {
  useLayoutEffect(() => { shownFolded = folded }, [folded])
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** The column moves as one with the page, its edge included. */
const EDGE_PX = 1

let running = 0

/**
 * The page starts from where it stood, `from` px aside. Meanwhile (`data-sliding`, styles/desk-keys.css)
 * the column brings its own ground under the rail, and the page's bar goes on past its right edge:
 * nothing opens on either side.
 */
function slidePage(from: number): void {
  const frame = document.querySelector<HTMLElement>('.app-layer')
  const page = frame?.querySelector<HTMLElement>('.app-main')
  if (!frame || !page || still()) return
  running += 1
  frame.dataset.sliding = ''
  const movement = page.animate({ transform: [`translateX(${from}px)`, 'none'] }, MOVE)
  // The panel stands against the other edge of the screen: it is held there, and the page goes under it.
  const panel = page.querySelector<HTMLElement>('[data-panel="workspace"]:not([inert])')
  panel?.animate({ translate: [`${-from}px 0`, 'none'] }, MOVE)
  const end = () => {
    running -= 1
    if (running === 0) delete frame.dataset.sliding
  }
  movement.finished.then(end, end)
}

/**
 * The column's own ref, which it also gives to `column`: React attaches it as the column comes, and
 * detaches it while it is still in the page, in time for the picture it leaves on its way out.
 */
export function useColumnSlide(column: RefObject<HTMLElement | null>): RefCallback<HTMLElement> {
  return useCallback((node: HTMLElement) => {
    column.current = node
    if (shownFolded && !isNavColumnFolded()) {
      const width = node.offsetWidth
      if (still()) node.animate({ opacity: [0, 1] }, FADE_MS)
      else node.animate({ transform: [`translateX(${-width}px)`, 'none'] }, MOVE)
      slidePage(-width - EDGE_PX)
    }
    return () => {
      column.current = null
      // Another space may have no list at all: nothing was folded, and nothing slides.
      if (shownFolded || !isNavColumnFolded() || !node.isConnected) return
      const width = node.offsetWidth
      const copy = picture(node)
      // Not a column any more, for whoever looks for one.
      delete copy.dataset.navColumn
      node.before(copy)
      const gone = copy.animate(still() ? { opacity: [1, 0] } : { transform: ['none', `translateX(${-width}px)`] }, still() ? FADE_MS : MOVE)
      gone.finished.then(() => copy.remove(), () => copy.remove())
      slidePage(width + EDGE_PX)
    }
  }, [column])
}

/**
 * Folds the column or brings it back. The key pressed goes with it, so the focus goes to the one
 * that does the opposite; pressed from elsewhere (⌘B in the message), it stays where it is.
 */
export function showNavColumn(shown: boolean): void {
  const at = document.activeElement
  const moves = at?.closest(shown ? '[data-nav-unfold]' : '[data-nav-column]') != null
  setNavColumnFolded(!shown)
  if (moves) requestAnimationFrame(() => giveFocus(document.querySelector<HTMLElement>(shown ? '[data-nav-column] [data-nav-fold]' : '[data-nav-unfold]'), { still: true }))
}

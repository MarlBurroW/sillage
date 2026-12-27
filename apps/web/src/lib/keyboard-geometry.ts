/**
 * The arithmetic behind `viewport.ts`, apart from the browser so it can be tested. Two kinds of
 * browser have to be read alike: those that shorten the page above the keyboard
 * (`interactive-widget=resizes-content`: Chrome, Safari from 27.3), and older iPhones, where the
 * page keeps its height and only the visual viewport shrinks.
 */

/** Heights in CSS pixels: the page's own, and what can be seen of it. */
export interface Heights {
  page: number
  visible: number
}

/**
 * Height that must be missing before a keyboard is recognized: under every keyboard, sideways
 * phones included, and over a browser's collapsing bars and an iPad's shortcut bar.
 */
export const KEYBOARD_MIN_PX = 120

/**
 * What the screen lost since it was at rest. The gap some installed apps report with no keyboard
 * at all is part of `rest`, so it never counts. A page that got shorter says something only where
 * the browser does it for a keyboard: on a computer, the person resized the window.
 */
export function lostHeight(now: Heights, rest: Heights | undefined, shortensPage: boolean): number {
  const gap = rest ? rest.page - rest.visible : 0
  const shortened = rest && shortensPage ? rest.page - now.page : 0
  return Math.max(0, Math.round(now.page - now.visible - gap + shortened))
}

/**
 * The strip of screen under an installed iOS app that nothing can reach, 0 almost everywhere. An
 * icon added when Sillage drew under the status bar keeps a page shifted up by that bar's height,
 * short of the same amount at the bottom: the home indicator then lies in the strip, and reserving
 * room for it as well would pay for it twice. An icon added since starts below the status bar and
 * ends at the bottom of the screen: as many pixels are missing, but above the page, and the whole
 * inset is due. The top inset tells the two apart. iOS gives the screen's size as held upright.
 */
export function stripUnderPage({ screen, page, landscape, topInset }: {
  screen: { width: number; height: number }
  page: number
  landscape: boolean
  topInset: number
}): number {
  if (topInset <= 0) return 0
  const side = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height)
  return Math.max(0, side - page)
}

/** What a finger did between touching and leaving a list: put the keyboard away or not. */
export function lowersKeyboard({ dx, dy, ms, onControl }: { dx: number; dy: number; ms: number; onControl: boolean }): boolean {
  // Pulled down, as one pulls a conversation to read what is above.
  if (dy > 24 && dy > Math.abs(dx)) return true
  // A tap on nothing in particular.
  return !onControl && ms < 350 && Math.hypot(dx, dy) < 10
}

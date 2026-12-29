import { useCallback, useLayoutEffect, type RefCallback, type RefObject } from 'react'
import { giveFocus } from './focus-ring'
import { lessMotion } from './less-motion'
import { picture } from './overlay-exit'
import { isNavColumnFolded, onNavColumnFold, setNavColumnFolded } from './sidebar'

/**
 * The column beside the rail comes and goes, and the page closes up behind it. The layout takes its
 * final widths at once, so a long thread wraps once; then each piece of the page goes from where it
 * stood to where it stands, by its own distance: the title keeps to the column's edge, the thread to
 * the middle, the keys at the right do not move. Moved as one, the page would first jump the wrong
 * way, its keys out of the screen. Only `translate` runs, which costs the page nothing.
 */

const MOVE: KeyframeAnimationOptions = { duration: 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
/** Without movement, it appears and leaves where it stands. */
const FADE_MS = 110

/** The lines at the top of a page, and what they hold, piece by piece: each keeps its distance to the edge it stands against. */
const LINES = '.desk-bar, .desk-strip, .wall-band'
const IN_LINE = ':is(.desk-bar-in, .desk-strip, .wall-band) > :not(.desk-bar-keys, [data-fit-space], [data-nav-unfold]), .desk-bar-keys > *'
/** A tool beside the page has lines of its own, between two edges that do not wait for them: its title would glide under its rail. */
const TOOL = '.tool-panel'
/** What the content holds as it is, in its middle or one beside the other. As wide as the page, it is drawn anew instead: it stands in its place at once. */
const WHOLE = '.desk-body-in, .board-lane, .start-column, .sg-conversation-width, .composer-dock, .aside-place > *'

type Place = Pick<DOMRect, 'left' | 'right' | 'top'>

interface Stood {
  line: Map<HTMLElement, Place>
  whole: Map<HTMLElement, Place>
  /** Right edge of the column as it shows, half gone maybe; null when there is none. */
  edge: number | null
}

export interface Piece<T> { of: T; before: Place; after: Place }

/** Half a pixel is no movement: a width divided in two leaves that much. */
const same = (a: number, b: number) => Math.abs(a - b) < 1
const seen = ({ before, after }: Piece<unknown>) => after.right > after.left && before.right > before.left

/**
 * How far from its place each piece of a line starts. One against the right edge does not move: a
 * button that found its words again only grew where it is. One that went to another line is there at once.
 */
export function glidesInLine<T>(pieces: Piece<T>[]): Map<T, number> {
  return new Map(pieces
    .filter((piece) => seen(piece) && same(piece.before.top, piece.after.top) && !same(piece.before.right, piece.after.right) && !same(piece.before.left, piece.after.left))
    .map(({ of, before, after }) => [of, before.left - after.left]))
}

/** The same for what the content holds. It is cut at the page's left edge, which none may cross: all of it then starts nearer, by as much. */
export function glidesWhole<T>(pieces: Piece<T>[], pageLeft: number): Map<T, number> {
  const moving = pieces.filter((piece) => seen(piece) && same(piece.before.right - piece.before.left, piece.after.right - piece.after.left) && !same(piece.before.left, piece.after.left))
  const room = Math.max(0, Math.min(...moving.map(({ after }) => after.left - pageLeft)))
  return new Map(moving.map(({ of, before, after }) => [of, Math.max(-room, before.left - after.left)]))
}

/** What is on the screen; `isNavColumnFolded` is what was asked. They differ for as long as React takes to draw it. */
let shownFolded = isNavColumnFolded()
/** Where everything stood as the column was asked for or put away, until it is drawn. */
let stood: Stood | null = null
let running: Animation[] = []

const read = (page: Element, pieces: string) => new Map([...page.querySelectorAll<HTMLElement>(pieces)].filter((node) => !node.closest(TOOL)).map((node) => [node, node.getBoundingClientRect()]))

// Told before React draws anything: whoever folds it, wherever from.
onNavColumnFold(() => {
  const page = document.querySelector('.app-main')
  stood = page && !lessMotion() ? {
    line: read(page, IN_LINE),
    whole: read(page, WHOLE),
    edge: document.querySelector('.nav-column')?.getBoundingClientRect().right ?? null,
  } : null
  // Pressed again on the way: everything starts over from where it is seen, and nothing is painted in between.
  for (const movement of running) movement.cancel()
  running = []
})

const glideFrom = (node: HTMLElement, from: number, to = 0) => node.animate({ translate: [`${from}px 0`, `${to}px 0`] }, MOVE)

function moveColumn(column: HTMLElement, from: number, to = 0): Animation {
  const movement = glideFrom(column, from, to)
  running.push(movement)
  return movement
}

/**
 * Meanwhile (`data-sliding`, styles/desk-keys.css) the column has its own ground and passes under the
 * rail, and the page's two lines go on under what the column has not covered yet.
 */
function slidePage(): void {
  const frame = document.querySelector<HTMLElement>('.app-layer')
  const page = frame?.querySelector<HTMLElement>('.app-main')
  const from = stood
  stood = null
  if (!frame || !page || !from || running.length === 0) return
  frame.dataset.sliding = shownFolded ? 'out' : 'in'
  const left = page.getBoundingClientRect().left
  // Those of the page itself: a panel, or a card of its content, may have its own further in.
  for (const line of page.querySelectorAll<HTMLElement>(LINES)) {
    if (!shownFolded && same(line.getBoundingClientRect().left, left)) line.dataset.goesOn = ''
    else delete line.dataset.goesOn
  }
  const now = (places: Map<HTMLElement, Place>) => [...places].map(([of, before]) => ({ of, before, after: of.getBoundingClientRect() }))
  const columnMoves = running
  let mine = columnMoves
  const glide = () => {
    for (const movement of mine) if (!columnMoves.includes(movement)) movement.cancel()
    const content = glidesWhole(now(from.whole), left)
    const away = [...content, ...glidesInLine(now(from.line))]
    // What stands in a piece that moves goes with it.
    running = mine = [...columnMoves, ...away.filter(([node]) => ![...content.keys()].some((piece) => piece !== node && piece.contains(node))).map(([node, by]) => glideFrom(node, by))]
  }
  glide()
  // The lines then fit their new width (lib/bar-fit.ts, PageStrip): an observer hears of it after those made before it, and still before anything is painted.
  const settled = new ResizeObserver(() => {
    settled.disconnect()
    if (running !== mine) return
    glide()
    void Promise.allSettled(mine.map((movement) => movement.finished)).then(() => {
      if (running !== mine) return
      running = []
      delete frame.dataset.sliding
      for (const line of page.querySelectorAll<HTMLElement>('[data-goes-on]')) delete line.dataset.goesOn
    })
  })
  settled.observe(page)
}

/** Called by whoever holds the column, above it: its effect runs once the column's ref has read `shownFolded`. */
export function useColumnShown(folded: boolean): void {
  useLayoutEffect(() => {
    if (shownFolded === folded) return
    shownFolded = folded
    slidePage()
  }, [folded])
}

/**
 * The column's own ref, which it also gives to `column`: React attaches it as the column comes, and
 * detaches it while it is still in the page, in time for the picture it leaves on its way out.
 */
export function useColumnSlide(column: RefObject<HTMLElement | null>): RefCallback<HTMLElement> {
  return useCallback((node: HTMLElement) => {
    column.current = node
    if (shownFolded && !isNavColumnFolded()) {
      if (lessMotion()) node.animate({ opacity: [0, 1] }, FADE_MS)
      else moveColumn(node, stood?.edge ? stood.edge - node.getBoundingClientRect().right : -node.offsetWidth)
    }
    return () => {
      column.current = null
      // Another space may have no list at all: nothing was folded, and nothing slides.
      if (shownFolded || !isNavColumnFolded() || !node.isConnected) return
      const copy = picture(node)
      // Not a column any more, for whoever looks for one.
      delete copy.dataset.navColumn
      node.before(copy)
      const gone = lessMotion() ? copy.animate({ opacity: [1, 0] }, FADE_MS)
        : moveColumn(copy, stood?.edge ? stood.edge - node.getBoundingClientRect().right : 0, -node.offsetWidth)
      gone.finished.then(() => copy.remove(), () => copy.remove())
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

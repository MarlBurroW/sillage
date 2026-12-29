import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { rootScale } from './root-scale'

/**
 * What gives way in a page's bar when the page is narrow, and in what order (`components/ui/PageBar`).
 * The bar never wraps and never grows. First the icons of its tabs go; then the account's pinned keys,
 * from the last, into « Plus »; then the secondary pieces of the context line; then the words of the
 * main action. Past that the tabs scroll, and the title is cut last. A step that would save nothing
 * is not taken: nothing leaves for the sake of the order.
 *
 * Pixels here are those of a root of 16 px: the bar is drawn in rem, and what is read of it is
 * brought back to that size (lib/root-scale.ts).
 */

/** From one key to the next, for the mouse and the finger alike. */
export const KEY_PITCH = 44
/** The title and its context get up to this much before any key does. */
const TITLES_PX = 360
/** What is left of a long context line under a short title. */
const CONTEXT_MIN_PX = 120
/** Between giving way and coming back: at the threshold itself, half a pixel would make the bar tremble. */
const SLACK_PX = 8
/** Under this, the tabs of a page have a line of their own (styles/desk-frame.css) and take nothing from the bar. */
export const TABS_LINE_PX = 640

/** Everything a bar holds at its full size, in pixels. */
export interface BarContents {
  /** Left once what never gives way has its place: the mark, the fixed keys, the main action's icon. */
  room: number
  title: number
  /** The context line with all its pieces, and without the secondary ones. */
  context: number
  contextMain: number
  /** With their icons, and what those take. */
  tabs: number
  tabIcons: number
  /** How many keys may join « Plus ». */
  keys: number
  /** « Plus » is there whatever the width. */
  more: boolean
  /** What the main action saves by keeping its icon alone. */
  words: number
}

export interface BarFit {
  tabIcons: boolean
  /** How many of the movable keys stay in the bar. */
  keys: number
  secondary: boolean
  words: boolean
  /** Nothing is left to put away: the tabs scroll and the title is cut. */
  tight: boolean
}

export const ROOMY: BarFit = { tabIcons: true, keys: Number.POSITIVE_INFINITY, secondary: true, words: true, tight: false }

const sameFit = (a: BarFit, b: BarFit) =>
  a.tabIcons === b.tabIcons && a.keys === b.keys && a.secondary === b.secondary && a.words === b.words && a.tight === b.tight

/** Every way of drawing the bar with the width it takes, from the roomiest to the tightest. */
function* ways(bar: BarContents): Generator<{ fit: BarFit; width: number }> {
  const titles = Math.min(TITLES_PX, Math.max(bar.title, bar.context))
  const fit = { tabIcons: true, keys: bar.keys, secondary: true, words: true, tight: false }
  const taken = () => bar.tabs - (fit.tabIcons ? 0 : bar.tabIcons)
    + (fit.keys + (bar.more || fit.keys < bar.keys ? 1 : 0)) * KEY_PITCH + (fit.words ? bar.words : 0)
  yield { fit: { ...fit }, width: titles + taken() }
  if (bar.tabIcons > 0) {
    fit.tabIcons = false
    yield { fit: { ...fit }, width: titles + taken() }
  }
  // « Plus » comes with the first one to go, in its very place: alone, it stays; of several, two go at once.
  const going = bar.more ? fit.keys : fit.keys > 1 ? fit.keys - 1 : 0
  for (let left = going - 1; left >= 0; left -= 1) {
    fit.keys = left
    yield { fit: { ...fit }, width: titles + taken() }
  }
  // Under a title as wide as the whole line, its pieces take nothing from anyone.
  const lean = Math.min(TITLES_PX, Math.max(bar.title, bar.contextMain))
  if (lean < titles) {
    fit.secondary = false
    yield { fit: { ...fit }, width: lean + taken() }
  }
  // The context line is cut before the title: the box is then as wide as the title alone.
  const least = Math.min(TITLES_PX, Math.max(bar.title, Math.min(bar.contextMain, CONTEXT_MIN_PX)))
  // Two lines longer than a title may be, with their secondary pieces and without: cut, the pieces that lead keep the room.
  if (bar.context > least && bar.contextMain < bar.context) fit.secondary = false
  yield { fit: { ...fit }, width: least + taken() }
  if (bar.words > 0) {
    fit.words = false
    yield { fit: { ...fit }, width: least + taken() }
  }
  yield { fit: { ...fit, secondary: bar.contextMain >= bar.context, tight: true }, width: Number.NEGATIVE_INFINITY }
}

/** The roomiest way that fits; one roomier than `before` waits for a little more than it needs. */
export function fitBar(bar: BarContents, before: BarFit | null = null): BarFit {
  let roomier = before !== null
  for (const { fit, width } of ways(bar)) {
    if (roomier && before && !roomierThan(fit, before)) roomier = false
    if (width + (roomier ? SLACK_PX : 0) <= bar.room) return fit
  }
  return { tabIcons: false, keys: 0, secondary: false, words: false, tight: true }
}

function roomierThan(fit: BarFit, before: BarFit): boolean {
  return Number(fit.tabIcons) > Number(before.tabIcons) || fit.keys > before.keys
    || Number(fit.secondary) > Number(before.secondary) || Number(fit.words) > Number(before.words)
    || Number(fit.tight) < Number(before.tight)
}

/** The pieces of a bar say what they are with `data-fit`; everything else in it never gives way. */
const PART = { titles: '[data-fit=titles]', title: '[data-fit=title]', context: '[data-fit=context]', tabs: '[data-fit=tabs]', key: '[data-fit=key]', more: '[data-fit=more]', words: '[data-fit=words]' }
/** The last width of a piece that is hidden now, and so has none. */
const widths = new WeakMap<Element, number>()

const px = (value: string) => Number.parseFloat(value) || 0

/** Width of a piece with its text whole, wherever it is cut: an ellipsis inside it hides that from its own width. */
function whole(node: HTMLElement): number {
  let width = node.scrollWidth
  if (width === 0) return widths.get(node) ?? 0
  for (const inside of node.querySelectorAll<HTMLElement>('*')) width += Math.max(0, inside.scrollWidth - inside.clientWidth - (inside.clientWidth === 0 ? inside.scrollWidth : 0))
  widths.set(node, width)
  return width
}

/** What the main action takes around its words, and as its icon alone: each as last drawn, only one of them being there. */
const around = new WeakMap<Element, { words: number; alone: number }>()

/**
 * What its words take, all that leaves with them included. Read rather than reckoned: out by a few
 * pixels, the bar would have more room without them than it needs to take them back, and never settle.
 */
function saves(words: HTMLElement, outer: (node: HTMLElement) => number, slim: boolean, scale: number): number {
  const action = words.parentElement!
  const width = whole(words)
  const seen = around.get(action) ?? { words: 64, alone: KEY_PITCH * scale }
  const now = slim ? { ...seen, alone: outer(action) } : { ...seen, words: outer(action) - width }
  around.set(action, now)
  return width + now.words - now.alone
}

function lineWidth(line: HTMLElement | null, keep: (piece: HTMLElement) => boolean = () => true): number {
  if (!line) return 0
  const pieces = [...line.children].filter((piece): piece is HTMLElement => piece instanceof HTMLElement && keep(piece))
  const gap = px(getComputedStyle(line).columnGap)
  // Text cut by half a pixel would still show its ellipsis: a line asks for the whole pixel.
  const own = (piece: HTMLElement) => { const { marginLeft, marginRight } = getComputedStyle(piece); return whole(piece) + px(marginLeft) + px(marginRight) }
  return pieces.reduce((total, piece) => total + own(piece), 0) + gap * Math.max(0, pieces.length - 1) + (pieces.length ? 1 : 0)
}

/** Reads what the page shows now, which the last answer may not have reached yet: in pixels of a root of 16. */
function read(bar: HTMLElement, always: boolean): Omit<BarContents, 'keys'> {
  const bare = 'bare' in bar.dataset
  const slim = 'slim' in bar.dataset
  const find = (selector: string) => bar.querySelector<HTMLElement>(selector)
  const style = getComputedStyle(bar)
  const inner = bar.clientWidth - px(style.paddingLeft) - px(style.paddingRight)
  // To the fraction of a pixel: rounded one by one, seven tabs may miss the room that would cut the title.
  const outer = (node: HTMLElement) => {
    const { width, marginLeft, marginRight } = getComputedStyle(node)
    return (node.offsetWidth && (px(width) || node.offsetWidth)) + px(marginLeft) + px(marginRight)
  }
  const titles = find(PART.titles)
  const tabs = find(PART.tabs)
  const words = find(PART.words)
  const keys = bar.querySelectorAll(PART.key).length
  const scale = rootScale()
  const pitch = KEY_PITCH * scale
  const said = words ? saves(words, outer, slim, scale) : 0

  let fixed = 0
  for (const child of bar.children) {
    if (!(child instanceof HTMLElement) || child === titles || child === tabs || 'fitSpace' in child.dataset) continue
    fixed += outer(child)
  }
  // Counted with the pieces that move: what the bar would hold without them. « Plus » is one of
  // these even when it always stands there, `ways` gives it its place.
  fixed -= (keys + (find(PART.more) ? 1 : 0)) * pitch + (slim ? 0 : said)
  if (titles) fixed += px(getComputedStyle(titles).marginRight)

  let tabsWidth = 0
  let icons = 0
  if (tabs && (bar.clientWidth >= TABS_LINE_PX * scale || bar.parentElement?.dataset.inPanel !== undefined)) {
    const all = [...tabs.querySelectorAll<HTMLElement>('[role=tab]')]
    icons = all.filter((tab) => tab.querySelector('[data-tab-icon]')).length * (16 * scale + 6)
    if (all.length > 0) {
      tabsWidth = all.reduce((total, tab) => total + outer(tab), 0) + (bare ? icons : 0)
        + px(getComputedStyle(tabs).marginLeft) + px(getComputedStyle(tabs).marginRight)
    }
  }
  return {
    room: (inner - fixed) / scale,
    title: lineWidth(find(PART.title)) / scale,
    context: lineWidth(find(PART.context)) / scale,
    contextMain: lineWidth(find(PART.context), (piece) => !('secondary' in piece.dataset)) / scale,
    tabs: tabsWidth / scale, tabIcons: icons / scale, more: always, words: said / scale,
  }
}

/**
 * Measures the bar once per change, of its width or of what it holds, and draws the result in the
 * same frame: read, then write, never one after the other for each piece.
 */
export function useBarFit(bar: RefObject<HTMLElement | null>, { movable, more }: { movable: number; more: boolean }): BarFit {
  const [fit, setFit] = useState<BarFit>(ROOMY)
  const now = useRef({ fit, movable, more })
  now.current.movable = movable
  now.current.more = more

  const measure = useCallback(() => {
    const node = bar.current
    if (!node || node.clientWidth === 0) return
    const { fit: before, movable: keys, more: always } = now.current
    const next = fitBar({ ...read(node, always), keys }, before === ROOMY ? null : before)
    if (sameFit(before, next)) return
    now.current.fit = next
    setFit(next)
  }, [bar])

  // What the page gave the bar has changed: before it is painted.
  useLayoutEffect(measure)

  useEffect(() => {
    const node = bar.current
    if (!node) return
    // Only the bar's own width: watching what is in it would have this wake itself up.
    const sizes = new ResizeObserver(() => flushSync(measure))
    sizes.observe(node)
    // Titles and tabs may change on their own, the bar's owner not being told.
    const texts = new MutationObserver(measure)
    for (const part of node.querySelectorAll(`${PART.titles}, ${PART.tabs}`)) texts.observe(part, { childList: true, characterData: true, subtree: true })
    let gone = false
    void document.fonts?.ready.then(() => { if (!gone) measure() })
    return () => {
      gone = true
      sizes.disconnect()
      texts.disconnect()
    }
  }, [bar, measure])
  return fit
}

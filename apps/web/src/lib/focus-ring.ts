/** Keys that move focus or the choice in a list. Not every key: a phone's own keyboard sends keys too. */
const MOVES_FOCUS = /^(Tab|Arrow|Home|End|Page|F6)/

/** Whether the last gesture came from the keyboard. Before any, the page has just opened: no ring. */
let keyed = false

/**
 * The focus ring is for whoever moves with a keyboard. Browsers also draw it after a finger: a layer
 * that closes while one was typing in it gives focus back to its button, which keeps the ring of the
 * field. `data-touched` on the root says a finger came last (styles/touch.css); the next key that
 * moves focus, on a tablet with a keyboard, takes it away.
 */
export function quietFocusRing(): void {
  const { dataset } = document.documentElement
  const options = { capture: true, passive: true }
  window.addEventListener('pointerdown', (event) => {
    keyed = false
    if (event.pointerType === 'mouse') delete dataset.touched
    else if (dataset.touched === undefined) dataset.touched = ''
  }, options)
  window.addEventListener('keydown', (event) => {
    // Held alone, a modifier is half of a click: ⌘ pressed on a link moves nothing.
    if (!/^(Meta|Control|Alt|Shift)$/.test(event.key)) keyed = true
    if (MOVES_FOCUS.test(event.key)) delete dataset.touched
  }, options)
}

/** The lines whose name covers them: they come into view whole, not the words alone. */
const LINE = '.desk-row, .desk-tr, .desk-side-row'

export const lastGestureWasKey = () => keyed

/**
 * Moves the focus from code, with the ring only when the keyboard asked for it: a click that folds
 * the column gives the focus to the key that unfolds it, and nobody should see it land. Brought into
 * view from its nearest edge, where the browser would put it in the middle and lose the reader.
 */
export function giveFocus(target: HTMLElement | null | undefined, { ring = keyed, still = false }: {
  ring?: boolean
  /** Already in sight: nothing scrolls. */
  still?: boolean
} = {}): boolean {
  if (!target?.isConnected) return false
  // What is no stop of its own, the page, holds the focus and nothing more: kept, the attribute would
  // have every tap on its text take the caret out of the message.
  if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) {
    target.tabIndex = -1
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true })
  }
  // `focusVisible` is newer than TypeScript's own types.
  target.focus({ preventScroll: true, focusVisible: ring } as FocusOptions)
  if (!still) (target.closest(LINE) ?? target).scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return document.activeElement === target
}

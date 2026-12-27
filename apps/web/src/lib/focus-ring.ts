/** Keys that move focus or the choice in a list. Not every key: a phone's own keyboard sends keys too. */
const MOVES_FOCUS = /^(Tab|Arrow|Home|End|Page|F6)/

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
    if (event.pointerType === 'mouse') delete dataset.touched
    else if (dataset.touched === undefined) dataset.touched = ''
  }, options)
  window.addEventListener('keydown', (event) => { if (MOVES_FOCUS.test(event.key)) delete dataset.touched }, options)
}

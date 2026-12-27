/**
 * The text size chosen in iOS's settings. A page meets it only in the system's own font: an element
 * out of sight wears that font, one em high, so its height is the size, and watching it follows the
 * setting, even changed from Control Center over the open app.
 *
 * On the root, `--sg-text-size` becomes the `rem` of a phone and `--sg-text-more` what the
 * conversation adds to it (styles/phone.css): the sizes of the app are in `rem`, so all of it
 * follows. Nothing is written where that font does not exist, on Android and on computers.
 */

/** Below it, 44 px targets shrink, iOS zooms into the fields, and the smallest labels go. */
const SMALLEST_PX = 16
/** Above it a row no longer holds a name and its value: only what is read goes on growing. */
const LARGEST_PX = 24
/** Room the narrowest screens keep, in `rem`: pages are drawn for no less. */
const NARROWEST_REM = 18
const MOST_READING = 1.75

/** `system`: the size of iOS's body text, 17 px unless changed, 14 to 23, up to 53 for accessibility. */
export function textSizes(system: number, width: number): { root: number; more: number } {
  const root = Math.max(SMALLEST_PX, Math.min(system, LARGEST_PX, width / NARROWEST_REM))
  return { root, more: Math.min(MOST_READING, Math.max(1, system / root)) }
}

/** Called once, before the first render. */
export function followTextSize(): void {
  if (!CSS.supports('font', '-apple-system-body')) return
  const root = document.documentElement
  const probe = document.createElement('span')
  probe.className = 'sg-text-probe'
  probe.setAttribute('aria-hidden', 'true')
  document.body.append(probe)
  let known = ''
  const read = () => {
    // The short side of the screen, so that turning the phone keeps the size; less in a tablet's side window.
    const width = Math.min(screen.width, screen.height, window.innerWidth)
    const { root: size, more } = textSizes(parseFloat(getComputedStyle(probe).fontSize), width)
    if (known === (known = `${size} ${more}`)) return
    root.dataset.textSize = ''
    root.style.setProperty('--sg-text-size', `${size}px`)
    root.style.setProperty('--sg-text-more', String(more))
  }
  read()
  new ResizeObserver(read).observe(probe)
  window.addEventListener('resize', read)
}

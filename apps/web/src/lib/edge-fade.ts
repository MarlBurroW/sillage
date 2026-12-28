/** Longest fade at an end that hides something, in pixels, unless told otherwise. */
const FADE_PX = 24

/**
 * Ref for a row that scrolls sideways: each end fades while there is more past it, by at most what
 * is hidden, so nothing dims once the end is reached. Written to the element rather than kept in
 * state: a finger moves it at every frame. Goes with the `edge-fade` class (styles/scrolling.css).
 */
export function edgeFade(node: HTMLElement | null, longest = FADE_PX): (() => void) | undefined {
  if (!node) return
  const measure = () => {
    const before = Math.min(longest, Math.max(0, node.scrollLeft))
    const after = Math.min(longest, Math.max(0, node.scrollWidth - node.clientWidth - node.scrollLeft))
    // Half a pixel of rounding is not something to see.
    node.style.setProperty('--fade-before', `${before < 1 ? 0 : before}px`)
    node.style.setProperty('--fade-after', `${after < 1 ? 0 : after}px`)
  }
  const sizes = new ResizeObserver(measure)
  const watch = () => {
    sizes.disconnect()
    sizes.observe(node)
    for (const child of node.children) sizes.observe(child)
    measure()
  }
  watch()
  const content = new MutationObserver(watch)
  content.observe(node, { childList: true })
  node.addEventListener('scroll', measure, { passive: true })
  return () => {
    sizes.disconnect()
    content.disconnect()
    node.removeEventListener('scroll', measure)
  }
}

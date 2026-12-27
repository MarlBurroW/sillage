/** Room taken by the status bar, the home indicator and a landscape cutout, in pixels. */
let insets: { top: number; right: number; bottom: number; left: number } | null = null
if (typeof window !== 'undefined') window.addEventListener('resize', () => { insets = null })

function measure() {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:var(--sg-safe-top) env(safe-area-inset-right, 0px) var(--sg-safe-bottom) env(safe-area-inset-left, 0px)'
  document.body.append(probe)
  const style = getComputedStyle(probe)
  const side = (value: string) => Number.parseFloat(value) || 0
  const measured = { top: side(style.paddingTop), right: side(style.paddingRight), bottom: side(style.paddingBottom), left: side(style.paddingLeft) }
  probe.remove()
  return measured
}

/**
 * Collision padding for menus and panels: Radix places them against the whole screen, where an
 * installed app also draws under the clock and the home indicator. Only scripts can tell it, hence
 * the measure, taken once per screen size.
 */
export function screenPadding(gap = 8) {
  insets ??= measure()
  return { top: insets.top + gap, right: insets.right + gap, bottom: insets.bottom + gap, left: insets.left + gap }
}

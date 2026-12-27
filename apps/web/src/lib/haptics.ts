/**
 * Short vibrations that confirm a gesture under the finger. Android only: Safari has no
 * `navigator.vibrate`, and since iOS 26.5 a scripted click on a hidden switch no longer ticks
 * either, so an iPhone gets its ticks from the real switches (components/ui/Switch.tsx).
 */
const PATTERNS = {
  /** A long press is recognised: a menu opens, a name shows. */
  select: 12,
  /** The row leaves the list and follows the finger. */
  lift: 18,
  /** It lands. */
  drop: 10,
  /** Letting go now would trigger the action (pull to refresh, a sheet about to close). */
  threshold: 8,
  /** The pocket lock opens: felt through cloth. */
  unlock: 30,
} as const

export function haptic(kind: keyof typeof PATTERNS): void {
  // Browsers ignore the call, with a console warning, until the page has been touched once.
  if (!navigator.userActivation?.hasBeenActive) return
  navigator.vibrate?.(PATTERNS[kind])
}

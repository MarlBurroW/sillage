import type { CSSProperties } from 'react'

/**
 * Fixed position of a preview opened from a span of text: aligned on its left edge, kept inside
 * the window, below it when `room` pixels fit there and above it otherwise (a composer sits at the
 * bottom of the screen).
 */
export function anchoredPosition(rect: DOMRect, width: number, room: number): CSSProperties {
  const shown = Math.min(width, window.innerWidth - 16)
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - shown - 8))
  return rect.bottom + room < window.innerHeight
    ? { left, width: shown, top: rect.bottom + 6 }
    : { left, width: shown, bottom: window.innerHeight - rect.top + 6 }
}

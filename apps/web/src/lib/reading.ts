import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

/** Which of `count` marks is under a point, from 0 at the left to 1. Points stand on the edges, bars between them. */
export function markAt(share: number, count: number, marks: 'points' | 'bars'): number {
  const place = marks === 'bars' ? Math.floor(share * count) : Math.round(share * (count - 1))
  return Math.min(count - 1, Math.max(0, place))
}

/** Where a key leads along the marks of a chart; `null` when it is not one of its keys. */
export function stepAlong(key: string, at: number | null, count: number): number | null {
  if (count === 0) return null
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'ArrowRight') return at === null ? 0 : Math.min(count - 1, at + 1)
  if (key === 'ArrowLeft') return at === null ? count - 1 : Math.max(0, at - 1)
  return null
}

/**
 * Reading a chart mark by mark: the pointer over it, a finger that slides along it, or ← → once it
 * has the focus. The whole height answers, not only the ink.
 */
export function useReading<E extends HTMLElement>(count: number, marks: 'points' | 'bars') {
  const [asked, setAt] = useState<number | null>(null)
  const area = useRef<E>(null)
  const at = asked === null || count === 0 ? null : Math.min(asked, count - 1)

  // A finger covers what it reads: what it read stays once lifted, until it lands elsewhere.
  useEffect(() => {
    if (asked === null) return
    const elsewhere = (event: globalThis.PointerEvent) => { if (event.pointerType !== 'mouse' && !area.current?.contains(event.target as Node)) setAt(null) }
    window.addEventListener('pointerdown', elsewhere, { capture: true, passive: true })
    return () => window.removeEventListener('pointerdown', elsewhere, { capture: true })
  }, [asked])

  const point = (event: PointerEvent) => {
    const box = area.current?.getBoundingClientRect()
    if (box && box.width > 0) setAt(markAt((event.clientX - box.left) / box.width, count, marks))
  }
  return {
    at,
    area,
    reading: {
      onPointerMove: point,
      onPointerDown: point,
      onPointerLeave: (event: PointerEvent) => { if (event.pointerType === 'mouse') setAt(null) },
      onBlur: () => setAt(null),
      onKeyDown: (event: KeyboardEvent) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        if (event.key === 'Escape' && at !== null) {
          event.preventDefault()
          setAt(null)
          return
        }
        const next = stepAlong(event.key, at, count)
        if (next === null) return
        event.preventDefault()
        setAt(next)
      },
    },
  }
}

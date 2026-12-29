import { useState, type FocusEvent } from 'react'

/** The lines in the order one reads them: those that left are gone, the new ones come last. */
export function keepOrder(order: readonly string[], wanted: readonly string[]): string[] {
  const here = new Set(wanted)
  const known = new Set(order)
  return [...order.filter((id) => here.has(id)), ...wanted.filter((id) => !known.has(id))]
}

/**
 * A list that sorts itself on live figures must not change under the reader: while the pointer or the
 * keyboard is in it, lines keep their places. `stale` says that the order asked for is another one by
 * now, and `settle` takes it. A new `basis` (another sort, another filter) is an order one asked for.
 */
export function useSteadyOrder(wanted: readonly string[], basis: string) {
  const [inside, setInside] = useState({ pointer: false, keyboard: false })
  const [kept, setKept] = useState({ order: wanted, basis })
  const order = keepOrder(kept.order, wanted)
  const stale = order.some((id, index) => id !== wanted[index])
  const free = kept.basis !== basis || (!inside.pointer && !inside.keyboard)
  if (free && (stale || kept.basis !== basis)) setKept({ order: wanted, basis })
  const set = (change: Partial<typeof inside>) => setInside((now) => ({ ...now, ...change }))
  return {
    order: free ? wanted : order,
    stale: stale && !free,
    settle: () => setKept({ order: wanted, basis }),
    holding: {
      onPointerEnter: () => set({ pointer: true }),
      onPointerLeave: () => set({ pointer: false }),
      onFocus: (event: FocusEvent) => { if (event.target.matches(':focus-visible')) set({ keyboard: true }) },
      onBlur: (event: FocusEvent) => { if (!event.currentTarget.contains(event.relatedTarget)) set({ keyboard: false }) },
    },
  }
}

import type { KeyboardEvent } from 'react'
import { giveFocus } from '../../lib/focus-ring'

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/**
 * The keys of a group of choices drawn as buttons: an arrow chooses the next one, `Home` and `End` the
 * first and the last. Each button carries its value in `data-choice`.
 *
 * From the one that has the focus rather than from the value chosen: the choice may take a moment to
 * come back, and a key held down repeats.
 */
export function radioKeys<T extends string>(values: readonly T[], choose: (value: T) => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const on = (event.target as HTMLElement).closest<HTMLElement>('[data-choice]')?.dataset.choice
    const at = values.findIndex((value) => value === on)
    if (at === -1) return
    const step = STEPS[event.key]
    const next = step ? values[(at + step + values.length) % values.length] : event.key === 'Home' ? values[0] : event.key === 'End' ? values.at(-1) : undefined
    if (next === undefined) return
    event.preventDefault()
    choose(next)
    giveFocus(event.currentTarget.querySelector<HTMLElement>(`[data-choice="${CSS.escape(next)}"]`))
  }
}

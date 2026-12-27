import { useSyncExternalStore } from 'react'

/**
 * `confirm()` in the app's own words: a question asked from an event handler, answered in a sheet
 * or a window like every other (components/AskedQuestion.tsx, mounted with the shell). For
 * something that cannot be taken back; `body` says what disappears and what stays.
 */
export interface AskedQuestion {
  title: string
  body: string
  confirmLabel: string
}

let asked: (AskedQuestion & { answer: (yes: boolean) => void }) | null = null
const listeners = new Set<() => void>()

function set(next: typeof asked): void {
  asked = next
  for (const listener of listeners) listener()
}

export function ask(question: AskedQuestion): Promise<boolean> {
  // One at a time: whoever asked first is told no.
  asked?.answer(false)
  return new Promise((resolve) => {
    set({ ...question, answer: (yes) => { set(null); resolve(yes) } })
  })
}

export function useAskedQuestion(): typeof asked {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    () => asked,
    () => null,
  )
}

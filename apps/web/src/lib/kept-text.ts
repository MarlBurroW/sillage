import { useCallback, useEffect, useState, type SetStateAction } from 'react'

/** For as long as the tab is open, and never on the device: past that, a message has its own drafts (lib/composer-drafts.ts). */
const kept = new Map<string, unknown>()

/** Signed out: what was being written is not for the next account. */
export const forgetKept = (): void => kept.clear()

/** What `useKeeping` holds under this key, to start from. */
export const keptUnder = <T>(key: string): T | undefined => kept.get(key) as T | undefined

/**
 * Holds what a page or a card is being filled with, so that leaving it by one click or by Back loses
 * nothing: mounted again, it starts from `keptUnder`. `value` is undefined as soon as there is nothing
 * to come back to, which forgets it: untouched, sent, given up.
 */
export function useKeeping(key: string, value: unknown): void {
  useEffect(() => {
    if (value === undefined) kept.delete(key)
    else kept.set(key, value)
  })
}

/** The texts of one page, by the key of each, for editors that say themselves when a draft begins and ends. */
export function keptTexts(page: string): Map<string, string> {
  const there = keptUnder<Map<string, string>>(page)
  if (there) return there
  const texts = new Map<string, string>()
  kept.set(page, texts)
  return texts
}

/**
 * The text of a small field that closes under the hand, with Escape or a click beside it: opened again
 * for the same thing, it has what was being written. `key` names that thing. `initial` is what the field
 * proposes by itself, and is not kept. Emptying the field forgets it, and so does `forget`, for a form
 * that closes on its success.
 */
export function useKeptText(key: string, initial = ''): [text: string, write: (next: SetStateAction<string>) => void, forget: () => void] {
  const [text, write] = useState(() => keptUnder<string>(key) ?? initial)
  useEffect(() => {
    if (text && text !== initial) kept.set(key, text)
    else kept.delete(key)
  }, [key, text, initial])
  return [text, write, useCallback(() => { kept.delete(key) }, [key])]
}

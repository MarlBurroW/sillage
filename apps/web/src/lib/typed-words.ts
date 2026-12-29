import { foldForMatch } from '@sillage/protocol'

/** What is typed above a list, as words that must all be there: neither their order, their capitals nor their accents count. */
export const typedWords = (query: string): string[] => foldForMatch(query).trim().split(/\s+/).filter(Boolean)

/** Whether a line has all of them, wherever each one is. Nothing typed keeps every line. */
export function hasWords(words: readonly string[], ...texts: readonly (string | null | undefined | false)[]): boolean {
  if (words.length === 0) return true
  const text = foldForMatch(texts.filter(Boolean).join('\n'))
  return words.every((word) => text.includes(word))
}

import type { Query, QueryKey } from '@tanstack/react-query'

/**
 * `placeholderData` for composer suggestion lists keyed by `[...scope, query]`: while the next
 * keystroke's request runs, keep the previous results instead of emptying the list, which made it
 * flash and the composer jump on every letter. Only within the same scope: another project's or
 * worktree's files must never stand in for this one's.
 */
export function keepPreviousSuggestions<T>(scope: readonly unknown[]) {
  return (previous: T | undefined, previousQuery: Query<T, Error, T, QueryKey> | undefined) => {
    const key = previousQuery?.queryKey
    return key && scope.every((part, index) => key[index] === part) ? previous : undefined
  }
}

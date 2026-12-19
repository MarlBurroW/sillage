import { replaceEqualDeep } from '@tanstack/react-query'
import { useRef } from 'react'

/**
 * `next`, keeping the previous value's identity wherever their content is equal: React Query's
 * structural sharing, for values the page rebuilds itself. Lists derived from the whole thread are
 * rebuilt at each beat of a streamed reply that may not touch them (sub-agents, background work):
 * shared, they stay the same object and the memoized views reading them skip the beat.
 */
export function useStructuralSharing<T>(next: T): T {
  const previous = useRef(next)
  previous.current = replaceEqualDeep(previous.current, next)
  return previous.current
}

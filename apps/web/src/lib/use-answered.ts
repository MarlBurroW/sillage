import { useSyncExternalStore } from 'react'
import { useQueryClient, type QueryKey, type QueryState } from '@tanstack/react-query'
import { isAnswered } from './local-store'

/**
 * Whether the server has answered this query since the page opened. Until then it may hold what the
 * last visit left on the device: enough to draw from, not to decide something once (a redirect, a
 * window that opens) nor to say that nothing goes on.
 */
export function useAnswered(key: QueryKey): boolean {
  const client = useQueryClient()
  return useSyncExternalStore(
    // The cache also speaks while a component renders, as it creates a query: only an answer counts.
    (listener) => client.getQueryCache().subscribe((event) => { if (event.type === 'updated') listener() }),
    () => isAnswered(client, key),
    () => false,
  )
}

/**
 * Whether each of these queries has spoken, if only to fail: for what is placed once and stays where it
 * was put, which has to know them all first. A first failure counts, as does a page out of reach: one
 * list that cannot be read must not hold back the others. What the device kept counts too.
 */
export function useHeard(keys: readonly QueryKey[]): boolean {
  const client = useQueryClient()
  return useSyncExternalStore(
    (listener) => client.getQueryCache().subscribe((event) => { if (event.type === 'updated') listener() }),
    () => keys.every((key) => hasSpoken(client.getQueryState(key))),
    () => false,
  )
}

export function hasSpoken(state: Pick<QueryState, 'data' | 'fetchFailureCount' | 'errorUpdateCount' | 'fetchStatus'> | undefined): boolean {
  return state !== undefined && (state.data !== undefined || state.fetchFailureCount > 0 || state.errorUpdateCount > 0 || state.fetchStatus === 'paused')
}

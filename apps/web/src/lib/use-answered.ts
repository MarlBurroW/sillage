import { useSyncExternalStore } from 'react'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'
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

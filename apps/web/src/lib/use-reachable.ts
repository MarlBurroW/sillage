import { useSyncExternalStore } from 'react'
import { wsClient } from './ws-client'

/** Whether the server can be counted on, for what the interface says (`WsClient.reachable`). */
export function useReachable(): boolean {
  return useSyncExternalStore(wsClient.onReachable, () => wsClient.reachable, () => true)
}

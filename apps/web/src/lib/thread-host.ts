import type { MachineReply, MachineToolRef } from '@sillage/protocol'
import { createContext, useContext } from 'react'
import { prefillComposer } from './composer-ref'
import {
  answerElicitation, answerQuestion, askSideQuestion, cancelQueuedMessage, decidePermission, decidePlan, resumeQueuedMessage,
  steerQueuedMessage,
} from './conversations'

const local = {
  decidePermission, decidePlan, answerQuestion, answerElicitation, askSideQuestion,
  cancelQueuedMessage, resumeQueuedMessage, steerQueuedMessage, prefillComposer,
}

// Bind a request to the row that rendered it. The CLI can recycle request IDs.
// The default keeps every existing local thread (including the wall) on its own API.
export type ThreadActions = typeof local & {
  readToolBody?: (ref: MachineToolRef, signal: AbortSignal) => Promise<MachineReply<'toolBody'>>
}
export const ThreadHost = createContext<((position?: number) => ThreadActions) | null>(null)
export function useThreadActions(position?: number): ThreadActions {
  const host = useContext(ThreadHost)
  return host ? host(position) : local
}
export function useLinkedThread() { return useContext(ThreadHost) !== null }

/** A linked message in transit must never expose the local outbox's write actions. */
export interface DeliveryControls {
  uncertain?: boolean
  state: 'sending' | 'sent' | 'waiting' | 'failed'
  error?: string
  retry?: () => void
  edit: () => void
  discard: () => void
}
export const ThreadDelivery = createContext<((id: string) => DeliveryControls | undefined) | null>(null)

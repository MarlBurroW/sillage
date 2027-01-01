import { skipToken, useQuery } from '@tanstack/react-query'
import type { EventBodyRef, ToolOutputDto } from '@sillage/protocol'
import { api } from './api'
import { useLinkedThread, useThreadActions } from './thread-host'

/**
 * Full tool output omitted by history replay. The log is immutable after the turn, so an open card never needs to refresh. Enable queries only when cards open: long conversations contain hundreds of large
 * outputs, few ever viewed, precisely why they no longer travel with the thread.
 */
export function useToolOutput(conversationId: string, toolCallId: string, enabled: boolean) {
  const linked = useLinkedThread()
  return useQuery({
    queryKey: ['tool-output', conversationId, toolCallId],
    queryFn: ({ signal }) =>
      api.get<ToolOutputDto>(`/api/conversations/${conversationId}/tools/${encodeURIComponent(toolCallId)}/output`, signal),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    enabled: enabled && !linked,
  })
}

/** No inactive body cache: closing/unmounting releases data and cancels an unfinished fetch.
 * Active cards own their bodies; the thread snapshots retain only the reference. */
export function useEventBody(conversationId: string, ref: (EventBodyRef & { position?: number }) | undefined) {
  const { readToolBody } = useThreadActions()
  // A linked reference and a local one are never interchangeable, even with matching IDs.
  const source = () => {
    if (!ref) return
    const { seq, field, block, position } = ref
    if (readToolBody) {
      if (position === undefined || field === 'patch') return
      return (signal: AbortSignal) => readToolBody({ position, seq, field }, signal)
    }
    if (position !== undefined) return
    return (signal: AbortSignal) => api.get<{ value: unknown }>(
      `/api/conversations/${conversationId}/events/${seq}/body/${field}${block === undefined ? '' : `?block=${block}`}`, signal,
    )
  }
  const load = source()
  return useQuery<{ value: unknown; truncated?: boolean }>({
    queryKey: ['event-body', conversationId, ref?.seq, ref?.field, ref?.position ?? ref?.block],
    queryFn: load ? ({ signal }) => load(signal) : skipToken,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })
}

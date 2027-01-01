import { useMemo } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { ModelFallback } from '@sillage/protocol'
import { leaveModelFallback } from './conversations'

/** The model standing in for the configured one, and the way back to it. */
export interface ModelStandIn {
  fallback: ModelFallback
  leave: () => void
  leaving: boolean
  error: string | null
}

/** The way back is a request to the session: the new state arrives through `model.fallback`. */
export function useModelStandIn(conversationId: string | undefined, fallback: ModelFallback | null | undefined,
  leave: (id: string) => Promise<unknown> = leaveModelFallback): ModelStandIn | null {
  const { mutate, isPending, error } = useMutation({ mutationFn: leave, networkMode: 'always', retry: false })
  return useMemo(() => fallback && conversationId
    ? { fallback, leave: () => mutate(conversationId), leaving: isPending, error: error?.message ?? null }
    : null, [fallback, conversationId, mutate, isPending, error])
}

/**
 * Readable name of a model the catalog may not list, since a fallback is often a generation it
 * dropped: `claude-opus-5-6` → « Opus 5.6 ». Anything else keeps its ID.
 */
export function modelIdName(id: string): string {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/i.exec(id)
  if (!match) return id
  const [, family, major, minor] = match
  return `${family![0]!.toUpperCase()}${family!.slice(1)} ${minor ? `${major}.${minor}` : major}`
}

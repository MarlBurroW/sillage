import { useEffect, useSyncExternalStore } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BASELINE_DECISION_SOURCES, decisionSourceKindSchema, type DecisionDto } from '@sillage/protocol'
import { api } from './api'
import { wsClient } from './ws-client'
import { queryKeys } from './query-keys'

/**
 * Sources this client can display: the server sends newer ones only to clients explicitly naming
 * them (see `requestedDecisionSources`).
 */
const SOURCES = `sources=${decisionSourceKindSchema.options.join(',')}`
// The queue and counter remain agent-only even against an older server.
const INBOX_SOURCES = `sources=${BASELINE_DECISION_SOURCES.join(',')}`

/**
 * Account decisions. Refetch on server change signals and every minute as fallback: deadlines pass
 * without user actions. `everySource` also brings the cleanings of worktrees proposed in the past,
 * which the queue and its counters leave out.
 */
export function useDecisions(status: 'pending' | 'all' = 'pending', { everySource = false, enabled = true }: { everySource?: boolean; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...queryKeys.decisions.byStatus(status), ...(everySource ? ['every'] : [])],
    queryFn: async () => (await api.get<{ decisions: DecisionDto[] }>(`/api/decisions?status=${status}&${everySource ? SOURCES : INBOX_SOURCES}`)).decisions,
    staleTime: 15_000,
    refetchInterval: 60_000,
    enabled,
  })
}

/** Nearest deadline first: the order they are lost in. */
export const byDeadline = (a: DecisionDto, b: DecisionDto) => a.expiresAt - b.expiresAt

/** All of them: what still waits, then what was settled, latest first. */
export function decisionHistory(decisions: readonly DecisionDto[]): DecisionDto[] {
  const settled = (decision: DecisionDto) => decision.answer?.at ?? decision.createdAt
  return [
    ...decisions.filter(({ status }) => status === 'pending').sort(byDeadline),
    ...decisions.filter(({ status }) => status !== 'pending').sort((a, b) => settled(b) - settled(a)),
  ]
}

export function useDecision(id: string | null) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: ['decision', id],
    queryFn: () => api.get<DecisionDto>(`/api/decisions/${id}?${SOURCES}`),
    enabled: Boolean(id),
    // A question opened from a list is already known: its window fills at once, and takes the keyboard to its answers.
    placeholderData: () => queryClient.getQueriesData<DecisionDto[]>({ queryKey: queryKeys.decisions.root() })
      .flatMap(([, list]) => list ?? []).find((decision) => decision.id === id),
  })
}

/** `onAnswered`: as soon as the server has it, before the lists are read again. */
export function useAnswerDecision(onAnswered?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, option, text }: { id: string; option: string | null; text: string }) =>
      api.post<DecisionDto>(`/api/decisions/${id}/answer`, { option, text }),
    onSuccess: (decision) => {
      onAnswered?.()
      queryClient.setQueryData(['decision', decision.id], decision)
      return queryClient.invalidateQueries({ queryKey: queryKeys.decisions.root() })
    },
  })
}

/** Follow server-pushed changes. */
export function useDecisionsLive(): void {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      wsClient.onDecisionsChanged(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.decisions.root() })
        void queryClient.invalidateQueries({ queryKey: ['decision'] })
      }),
    [queryClient],
  )
}

// --- Open decision shared outside React --------------------------------------

let openId: string | null = null

/** How a decision was opened: with an answer already chosen, or to be answered in one's own words. */
export interface OpenedDecision {
  option: string | null
  words: boolean
}
let opened: OpenedDecision = { option: null, words: false }
const listeners = new Set<() => void>()

/**
 * Open a decision's window from anywhere: page, column, wall, toast, palette. An answer pressed there
 * comes with it, already chosen (`option`); `words` starts in the free answer. `null` closes it.
 */
export function openDecision(id: string | null, option: string | null = null, words = false): void {
  openId = id
  opened = { option, words }
  for (const listener of listeners) listener()
}

export const openedDecision = () => opened

export function useOpenDecision(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => openId,
    () => openId,
  )
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'
import type { TerminalDto } from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'

/**
 * Project terminal lifecycle. Scope by project rather than conversation: lists are shared
 * project-wide and servers launched in shells cannot become hidden behind archived sessions.
 * Processes live in daemon memory; restart interrupts them but restores their entries marked
 * interrupted with the last screen.
 */
export function useTerminals(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.terminals.ofProject(projectId),
    queryFn: () => api.get<TerminalDto[]>(`/api/projects/${projectId}/terminals`),
    enabled,
    staleTime: 5_000,
  })
}

export function useOpenTerminal(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input?: { conversationId?: string; cwd?: string }) =>
      api.post<TerminalDto>(`/api/projects/${projectId}/terminals`, input ?? {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.terminals.ofProject(projectId) }),
  })
}

/** A new shell in an ended shell's tab and directory, below its last screen. */
export function useRelaunchTerminal(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (terminalId: string) =>
      api.post<TerminalDto>(`/api/projects/${projectId}/terminals/${terminalId}/relaunch`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.terminals.ofProject(projectId) }),
  })
}

/**
 * Tab order, saved for the project. The list moves at once and goes back if the server refuses:
 * a dragged tab must not jump home while the request travels.
 */
export function useReorderTerminals(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => api.put<TerminalDto[]>(`/api/projects/${projectId}/terminals/order`, { ids }),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.terminals.ofProject(projectId) })
      const previous = queryClient.getQueryData<TerminalDto[]>(queryKeys.terminals.ofProject(projectId))
      if (previous) {
        const byId = new Map(previous.map((terminal) => [terminal.id, terminal]))
        const moved = ids.map((id) => byId.get(id)).filter((terminal) => terminal !== undefined)
        queryClient.setQueryData(queryKeys.terminals.ofProject(projectId), [...moved, ...previous.filter((terminal) => !ids.includes(terminal.id))])
      }
      return { previous }
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.terminals.ofProject(projectId), context.previous)
    },
    onSuccess: (ordered) => queryClient.setQueryData(queryKeys.terminals.ofProject(projectId), ordered),
  })
}

export function useCloseTerminal(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (terminalId: string) =>
      api.delete(`/api/projects/${projectId}/terminals/${terminalId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.terminals.ofProject(projectId) }),
  })
}

export function useRenameTerminal(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      api.patch<TerminalDto>(`/api/projects/${projectId}/terminals/${id}`, { title }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.terminals.ofProject(projectId) }),
  })
}

/**
 * Reloads the list a moment after a command line is submitted: a `cd` changes the directory a tab
 * shows, and nothing else tells the page. Debounced, so a burst of Enter costs one request.
 */
export function useRefreshTerminals(projectId: string, delayMs = 600): () => void {
  const queryClient = useQueryClient()
  const timer = useRef<number | null>(null)
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])
  return useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      timer.current = null
      void queryClient.invalidateQueries({ queryKey: queryKeys.terminals.ofProject(projectId) })
    }, delayMs)
  }, [queryClient, projectId, delayMs])
}

import { useMemo, useSyncExternalStore } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { RestartResumeDto, RestartResumeReason } from '@sillage/protocol'
import { api } from './api'
import type { MessageKey } from './i18n'
import { queryKeys } from './query-keys'

/**
 * Sessions a restart of Sillage cut, still to resume: `scheduled` ones resume by themselves shortly,
 * `offered` ones wait for the account. Reread with the conversation lists (`list-kinds.ts`).
 */
interface RestartResumes { sessions: RestartResumeDto[] }

const NONE: RestartResumeDto[] = []

export function useRestartResumes() {
  return useQuery({
    queryKey: queryKeys.restartResumes.mine(),
    queryFn: async () => (await api.get<RestartResumes>('/api/restart-resumes')).sessions,
    staleTime: 30_000,
  }).data ?? NONE
}

/** Only what waits for an answer. */
export function useOfferedResumes(): RestartResumeDto[] {
  const sessions = useRestartResumes()
  return useMemo(() => sessions.filter((session) => session.status === 'offered'), [sessions])
}

/** Resumes or dismisses these sessions, or every offered one. */
export function useAnswerRestartResumes() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ action, conversationIds }: { action: 'resume' | 'dismiss'; conversationIds?: string[] }) =>
      (await api.post<RestartResumes>(`/api/restart-resumes/${action}`, { conversationIds })).sessions,
    onSuccess: (sessions) => queryClient.setQueryData(queryKeys.restartResumes.mine(), sessions),
  })
}

/** Said only when it explains why Sillage did not resume by itself; `manual` needs no reason. */
export const RESTART_RESUME_REASONS: Partial<Record<RestartResumeReason, MessageKey>> = {
  crash_loop: 'restartResume.reason.crash_loop',
  already_resumed: 'restartResume.reason.already_resumed',
  failed: 'restartResume.reason.failed',
  agent_unavailable: 'restartResume.reason.agent_unavailable',
  conversation_resent: 'restartResume.reason.conversation_resent',
}

// --- The dialog, opened from Activity whatever the page -----------------------

let open = false
const listeners = new Set<() => void>()

export function openRestartResumes(next: boolean): void {
  open = next
  for (const listener of listeners) listener()
}

export function useRestartResumesOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
    () => open,
  )
}

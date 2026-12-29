import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ParakeetStatusDto, VoiceJob } from '@sillage/protocol'
import { api } from '../api'
import type { MessageKey } from '../i18n'
import { queryKeys } from '../query-keys'

const KEY = ['parakeet']

/** Why this machine cannot have it. */
export const UNSUPPORTED: Record<NonNullable<ParakeetStatusDto['unsupported']>, MessageKey> = {
  platform: 'voice.parakeet.unsupported.platform',
  memory: 'voice.parakeet.unsupported.memory',
}

/** The model Sillage installs on its own machine, followed while it comes. The server tells administrators only: `enabled` keeps anyone else from asking. */
export function useParakeet(enabled = true) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<ParakeetStatusDto>('/api/voice/parakeet', signal),
    enabled,
    refetchInterval: ({ state }) => (state.data?.state === 'installing' ? 700 : false),
  })
  const state = query.data?.state
  // The server connects it by itself once it works: read again who listens.
  useEffect(() => {
    if (state === 'ready') void queryClient.invalidateQueries({ queryKey: queryKeys.appSettings.root() })
  }, [state, queryClient])
  return query
}

/** Starts the installation or stops it; what came is kept for the next attempt. */
export function useParakeetInstall() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (request: { takes: readonly VoiceJob[] } | 'cancel') => request === 'cancel'
      ? api.post<ParakeetStatusDto>('/api/voice/parakeet/cancel', {})
      : api.post<ParakeetStatusDto>('/api/voice/parakeet/install', request),
    onSuccess: (status) => { queryClient.setQueryData(KEY, status) },
  })
}

/** Removing the provider takes the model with it. */
export const parakeetKey = KEY

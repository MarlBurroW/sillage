import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { BrowserStatusDto, PersonalBrowserStatusDto } from '@sillage/protocol'
import { api } from './api'

const KEY = ['personal-browser']
const endpoint = (id: string) => `/api/conversations/${id}/personal-browser`

/** Account-owned browser grants are deliberately separate from shared agent browsers. */
export function usePersonalBrowser(conversationId: string) {
  return useQuery({
    queryKey: [...KEY, conversationId],
    queryFn: ({ signal }) => api.get<PersonalBrowserStatusDto>(endpoint(conversationId), signal),
    refetchInterval: (query) => query.state.data?.eligible === false ? false : 2000,
    retry: false,
  })
}

export function useReleaseBrowserDevice(conversationId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete('/api/conversations/' + conversationId + '/browser-device-destination'),
    onSuccess: () => client.invalidateQueries({ queryKey: [...KEY, conversationId] }),
  })
}

export function usePausePersonalBrowser(conversationId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (paused: boolean) => api.post(`${endpoint(conversationId)}/pause`, { paused }),
    onSuccess: () => client.invalidateQueries({ queryKey: [...KEY, conversationId] }),
  })
}

export function useDisconnectPersonalBrowser(conversationId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete(endpoint(conversationId)),
    onSuccess: () => client.invalidateQueries({ queryKey: [...KEY, conversationId] }),
  })
}

/** A personal browser only needs the tools; installing a server-side Chromium would be wasted. */
export function useInstallPersonalBrowserTools() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<BrowserStatusDto>('/api/browser-extension/install'),
    onSuccess: (status) => {
      client.setQueryData(['browser-status'], status)
      void client.invalidateQueries({ queryKey: KEY })
    },
  })
}

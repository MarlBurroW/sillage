import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PersonalBrowserPairDto } from '@sillage/protocol'
import { api } from './api'

const endpoint = '/api/me/browser-devices'
const key = ['my-browser-devices']

export interface BrowserDevice {
  id: string
  name: string
  connected: boolean
  available: boolean
}

export function useBrowserDevices() {
  return useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<{ devices: BrowserDevice[] }>(endpoint, signal),
    refetchInterval: 3000,
  })
}

export function useEnrollBrowser() {
  return useMutation({ mutationFn: () => api.post<PersonalBrowserPairDto>(endpoint + '/pair'), gcTime: 0 })
}

export function useForgetBrowser() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(endpoint + '/' + encodeURIComponent(id)),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  })
}

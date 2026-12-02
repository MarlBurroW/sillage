import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UserBrowserDevicesDto } from '@sillage/protocol'
import { api, ApiRequestError } from './api'

/**
 * The user's own browsers, linked through the Sillage extension: data for Settings › Browser, the
 * install dialog and the agent's offer card. Each screen decides how to show it.
 */

const DEVICES_KEY = ['user-browser-devices']

/** Where the extension downloads, stamped with this address and a single-use link ticket. */
export const USER_BROWSER_DOWNLOAD = '/api/user-browser/extension.zip'

/** Starts the download; the response is an attachment, so the page stays where it is. */
export function downloadExtension(): void {
  const anchor = document.createElement('a')
  anchor.href = USER_BROWSER_DOWNLOAD
  anchor.download = 'sillage-extension.zip'
  anchor.click()
}

/** `watch` while a dialog waits for a new browser to link; otherwise state changes slowly. */
export function useUserBrowsers(watch = false) {
  return useQuery({
    queryKey: DEVICES_KEY,
    queryFn: () => api.get<UserBrowserDevicesDto>('/api/user-browser/devices'),
    refetchInterval: watch ? 1500 : 15_000,
    select: (data) => data.devices,
  })
}

export function useRevokeUserBrowser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/user-browser/devices/${encodeURIComponent(id)}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: DEVICES_KEY }),
  })
}

/** Names a browser; agents pick browsers by name, so another of the account's may not have it. */
export function useRenameUserBrowser() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) =>
      api.patch<void>(`/api/user-browser/devices/${encodeURIComponent(id)}`, { label }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: DEVICES_KEY }),
  })
}

/** Why a rename failed, for the form to say: the name is taken, or it could not be saved. */
export function renameFailure(error: unknown): 'taken' | 'failed' | null {
  if (!error) return null
  return error instanceof ApiRequestError && error.code === 'device_name_taken' ? 'taken' : 'failed'
}

/** The owner turns the agent's offer down; the agent hears it and goes on without. */
export function useDismissBrowserOffer(conversationId: string) {
  return useMutation({
    mutationFn: (requestId: string) =>
      api.post<void>(`/api/conversations/${encodeURIComponent(conversationId)}/user-browser-offers/${encodeURIComponent(requestId)}/dismiss`),
  })
}

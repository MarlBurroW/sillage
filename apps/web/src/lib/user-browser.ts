import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { USER_BROWSER_LINK_PAGE, type UserBrowserDevicesDto, type UserBrowserExtensionFolderDto, type UserBrowserLinkTicketDto } from '@sillage/protocol'
import { api, ApiRequestError } from './api'

/**
 * The user's own browsers, linked through the Sillage extension: data for Settings › Your browser, the
 * install dialog and the agent's offer card. Each screen decides how to show it.
 */

const DEVICES_KEY = ['user-browser-devices']

/** Where the extension downloads, stamped with this address and a single-use link ticket. */
export const USER_BROWSER_DOWNLOAD = '/api/user-browser/extension.zip'

/**
 * In the Desktop app's window, which can show a folder: the extension is written to one for this
 * machine's Chrome rather than downloaded. Absent in browsers, the Desktop app's remote ones included.
 */
export const desktopExtension = typeof window === 'undefined' ? undefined : window.sillageDesktop?.browserExtension

/** Writes the extension to the Desktop app's folder with a fresh link ticket, and returns the folder. */
export function usePrepareExtensionFolder() {
  return useMutation({
    mutationFn: () => api.post<UserBrowserExtensionFolderDto>('/api/user-browser/extension-folder'),
  })
}

/**
 * Whether the browser showing Sillage has the extension, found through its link page, which web
 * pages may load: then Sillage links it in place instead of offering the download. Never in the
 * Desktop app's window, which is not Chrome.
 */
export function useExtensionHere(enabled: boolean) {
  return useQuery({
    queryKey: ['user-browser-extension-here'],
    enabled: enabled && !desktopExtension,
    queryFn: async () => {
      try {
        await fetch(USER_BROWSER_LINK_PAGE, { mode: 'no-cors', cache: 'no-store' })
        return true
      } catch {
        return false
      }
    },
    staleTime: 0,
    retry: false,
  })
}

/**
 * Links this browser through the extension's link page with a fresh ticket. The tab opens before
 * the ticket arrives, while the click still allows opening one.
 */
export function useLinkThisBrowser() {
  return useMutation({
    mutationFn: async () => {
      const tab = window.open('', '_blank')
      try {
        const { instance, ticket } = await api.post<UserBrowserLinkTicketDto>('/api/user-browser/link-ticket')
        const url = `${USER_BROWSER_LINK_PAGE}#${new URLSearchParams({ instance, ticket })}`
        if (tab) tab.location.href = url
        else window.open(url, '_blank')
      } catch (err) {
        tab?.close()
        throw err
      }
    },
  })
}

/** Starts the download; the response is an attachment, so the page stays where it is. */
export function downloadExtension(): void {
  const anchor = document.createElement('a')
  anchor.href = USER_BROWSER_DOWNLOAD
  anchor.download = 'sillage-extension.zip'
  anchor.click()
}

/** The extension version a download from this Sillage carries, to tell outdated browsers. */
export function useLatestExtensionVersion() {
  return useQuery({
    queryKey: DEVICES_KEY,
    queryFn: () => api.get<UserBrowserDevicesDto>('/api/user-browser/devices'),
    staleTime: 15_000,
    select: (data) => data.latestVersion,
  })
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

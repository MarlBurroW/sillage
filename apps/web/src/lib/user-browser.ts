import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { USER_BROWSER_LINK_BROWSER_PATH, USER_BROWSER_LINK_PAGE, type UserBrowserDevicesDto, type UserBrowserLinkTicketDto } from '@sillage/protocol'
import { api, ApiRequestError } from './api'

/**
 * The user's own browsers, linked through the Sillage extension: data for Settings › Your browser, the
 * install dialog and the agent's offer card. Each screen decides how to show it. Sillage serves no
 * extension: browsers install it from the Chrome Web Store, then link with a single-use ticket.
 */

const DEVICES_KEY = ['user-browser-devices']

/**
 * In the Desktop app's window, which is not the user's Chrome: the browser to link is another
 * application, reached through the link page below. False in browsers, the Desktop app's remote
 * ones included.
 */
export const inDesktopWindow = typeof window !== 'undefined' && window.sillageDesktop !== undefined

/** A fresh single-use link ticket, valid for half an hour, with the address the extension calls back. */
export function usePrepareLinkTicket() {
  return useMutation({
    mutationFn: () => api.post<UserBrowserLinkTicketDto>('/api/user-browser/link-ticket'),
  })
}

/**
 * Sillage's own page that hands the ticket to the extension of the browser opening it: the ticket
 * rides in the fragment, which no server receives. The Desktop app opens it in the user's browser.
 */
export function linkBrowserUrl({ instance, ticket }: UserBrowserLinkTicketDto): string {
  return `${instance}${USER_BROWSER_LINK_BROWSER_PATH}#${new URLSearchParams({ ticket })}`
}

/** The extension's link page for this ticket: it shows the address, then links once confirmed. */
export function extensionLinkPage({ instance, ticket }: UserBrowserLinkTicketDto): string {
  return `${USER_BROWSER_LINK_PAGE}#${new URLSearchParams({ instance, ticket })}`
}

/**
 * Whether the browser showing Sillage has the extension, found through its link page, which web
 * pages may load: then Sillage links it in place instead of offering the store. Never in the
 * Desktop app's window, which is not Chrome. `watch` once the store page is open: asked every two
 * seconds until the extension answers, and again whenever the tab comes back to the front (the
 * query is always stale).
 */
export function useExtensionHere(enabled: boolean, watch = false) {
  return useQuery({
    queryKey: ['user-browser-extension-here'],
    enabled: enabled && !inDesktopWindow,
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
    refetchInterval: (query) => (watch && !query.state.data ? 2000 : false),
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
        const url = extensionLinkPage(await api.post<UserBrowserLinkTicketDto>('/api/user-browser/link-ticket'))
        if (tab) tab.location.href = url
        else window.open(url, '_blank')
      } catch (err) {
        tab?.close()
        throw err
      }
    },
  })
}

/** `watch` while a dialog waits for a new browser to link; otherwise state changes slowly. */
export function useUserBrowsers(watch = false, enabled = true) {
  return useQuery({
    queryKey: DEVICES_KEY,
    queryFn: () => api.get<UserBrowserDevicesDto>('/api/user-browser/devices'),
    enabled,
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

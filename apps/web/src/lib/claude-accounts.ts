import { useCallback, useSyncExternalStore } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { claudeLoginExpiry, type ClaudeAccount, type ClaudeAccountListDto, type ClaudeHostLoginDto, type ClaudeLoginStatusDto } from '@sillage/protocol'
import { api } from './api'
import { useCurrentUser } from './session'

/**
 * Additional Claude accounts for the current user. As with Git credentials, no hook reads a token
 * because the API never returns one. The composer displays the account category only when there is
 * a choice.
 */

const ACCOUNTS_KEY = ['claude-accounts']
const HOST_LOGIN_KEY = ['claude-host-login']

/** A host login is instance-wide, so only administrators see its state. */
export function useClaudeHostLogin() {
  const { data: user } = useCurrentUser()
  return useQuery({
    queryKey: [...HOST_LOGIN_KEY, user?.id],
    queryFn: () => api.get<ClaudeHostLoginDto>('/api/claude-accounts/host-login'),
    enabled: Boolean(user?.isAdmin),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  })
}

const EXPIRY_DISMISSED_KEY = 'sillage.hostExpiryDismissed'
const expiryListeners = new Set<() => void>()

function readDismissedExpiry(): string | null {
  try { return localStorage.getItem(EXPIRY_DISMISSED_KEY) } catch { return null }
}

function subscribeDismissedExpiry(listener: () => void) {
  expiryListeners.add(listener)
  window.addEventListener('storage', listener)
  return () => { expiryListeners.delete(listener); window.removeEventListener('storage', listener) }
}

/**
 * Host sign-in expiry as an Activity row, or null when there is nothing to show. The row can be
 * dismissed for one expiry date at one level: it comes back when the date gets closer (soon →
 * urgent → expired) or when a new sign-in brings another date: a warning that cannot be cleared
 * for ten days ends up ignored.
 */
export function useHostExpiryNotice() {
  const { data } = useClaudeHostLogin()
  const dismissed = useSyncExternalStore(subscribeDismissedExpiry, readDismissedExpiry, () => null)
  const level = data ? claudeLoginExpiry(data.loginExpiresAt) : null
  const stamp = level && data?.loginExpiresAt ? `${data.loginExpiresAt}|${level}` : null
  const dismiss = useCallback(() => {
    if (!stamp) return
    try { localStorage.setItem(EXPIRY_DISMISSED_KEY, stamp) } catch { /* private mode: dismissal lasts until reload */ }
    for (const listener of expiryListeners) listener()
  }, [stamp])
  return { hostExpiry: stamp && stamp !== dismissed ? data ?? null : null, dismiss }
}

export function useRefreshClaudeHostLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.get<ClaudeHostLoginDto>('/api/claude-accounts/host-login?refresh=1'),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: HOST_LOGIN_KEY }),
  })
}

export function useClaudeAccounts(enabled = true) {
  return useQuery({
    queryKey: ACCOUNTS_KEY,
    queryFn: () => api.get<ClaudeAccountListDto>('/api/claude-accounts'),
    enabled,
    // The list changes only from settings, which invalidates it itself.
    staleTime: 60 * 60 * 1000,
  })
}

export function useCreateClaudeAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { label: string; token: string }) =>
      api.post<ClaudeAccount>('/api/claude-accounts', input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY }),
  })
}

export function useUpdateClaudeAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; label?: string; token?: string }) =>
      api.patch<void>(`/api/claude-accounts/${encodeURIComponent(id)}`, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY })
      // Usage read with the previous token may describe a different account.
      void queryClient.invalidateQueries({ queryKey: ['usage'] })
    },
  })
}

export function useDeleteClaudeAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/claude-accounts/${encodeURIComponent(id)}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY }),
  })
}

/**
 * Guided subscription login: the server controls `claude setup-token`; the screen shows the URL,
 * collects the page's code, and forwards it. Create the account when the CLI prints its token.
 */
/**
 * Outside `ACCOUNTS_KEY`, not nested under it: invalidating the list would invalidate login
 * tracking, whose completion invalidates the list. This loop reached forty requests per second and
 * froze the screen on verification (October 13, 2026).
 */
const loginKey = (loginId: string) => ['claude-login', loginId]

export function useStartClaudeLogin() {
  return useMutation({
    mutationFn: (input: { label: string }) =>
      api.post<ClaudeLoginStatusDto>('/api/claude-accounts/login', input),
  })
}

/** Renews the host CLI sign-in (administrators); then followed like an account login. */
export function useStartClaudeHostLogin() {
  return useMutation({
    mutationFn: () => api.post<ClaudeLoginStatusDto>('/api/claude-accounts/host-login', {}),
  })
}

/** What a finished login changed: the new account, or the host sign-in. */
function refreshAfterLogin(queryClient: ReturnType<typeof useQueryClient>, status: ClaudeLoginStatusDto) {
  if (status.state !== 'done') return
  if (status.kind === 'host') {
    void queryClient.invalidateQueries({ queryKey: HOST_LOGIN_KEY })
    // Model lists and the CLI's own usage follow the host sign-in.
    void queryClient.invalidateQueries({ queryKey: ['usage'] })
    return
  }
  void queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY })
  void queryClient.invalidateQueries({ queryKey: ['usage'] })
}

export function useClaudeLoginStatus(loginId: string | null) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: loginKey(loginId ?? ''),
    queryFn: async () => {
      const status = await api.get<ClaudeLoginStatusDto>(`/api/claude-accounts/login/${encodeURIComponent(loginId ?? '')}`)
      // Polling detects completion; submitting a code merely forwards it. Newly created accounts
      // must appear without reload.
      refreshAfterLogin(queryClient, status)
      return status
    },
    enabled: loginId !== null,
    // The CLI may stop itself (timeout or error): poll while it waits and verifies a code, since
    // submission merely forwards it.
    refetchInterval: (query) =>
      query.state.data?.state === 'done' || query.state.data?.state === 'failed' ? false : 2000,
    staleTime: 0,
  })
}

export function useSubmitClaudeLoginCode(loginId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { code: string }) =>
      api.post<ClaudeLoginStatusDto>(`/api/claude-accounts/login/${encodeURIComponent(loginId ?? '')}/code`, input),
    onSuccess: (status) => {
      queryClient.setQueryData(loginKey(loginId ?? ''), status)
      refreshAfterLogin(queryClient, status)
    },
  })
}

export function useCancelClaudeLogin() {
  return useMutation({
    mutationFn: (loginId: string) => api.delete<void>(`/api/claude-accounts/login/${encodeURIComponent(loginId)}`),
  })
}

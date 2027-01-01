import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { CurrentUser } from '@sillage/protocol'
import { ApiRequestError, api } from './api'
import { forgetDrafts } from './editor-documents'
import { forgetKept } from './kept-text'
import { forgetLocalStore } from './local-store'
import { currentAccount, forgetAccount, forgetTabData } from './persisted-map'
import { queryKeys } from './query-keys'
import { forgetToasts } from './toasts'

/** Past this, a server that took the request and stays silent is out of reach like any other. */
const ANSWER_TIMEOUT_MS = 10_000
const MAX_RETRY_MS = 15_000

/** Failed readings of the session in a row, which space the next ones. */
let refusals = 0

/** Everything read for an account leaves with it, from memory and from the device. */
function dropSession(queryClient: QueryClient): void {
  forgetTabData()
  void forgetLocalStore()
  forgetToasts()
  forgetKept()
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.auth.root()[0] && query.queryKey[0] !== queryKeys.system.root()[0] })
}

/**
 * The signed-in account: `null` when the server says the session is over, and only then. A server
 * out of reach says nothing of it: the query fails and keeps the account it knew, from the device
 * at launch (`local-store`), and it is asked again until it answers.
 */
export function useCurrentUser() {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: queryKeys.auth.me(),
    queryFn: async () => {
      const read = async () => {
        try {
          return await api.get<CurrentUser>('/api/auth/me', AbortSignal.timeout(ANSWER_TIMEOUT_MS))
        } catch (err) {
          // No session is the logged-out state, not an error to display.
          if (err instanceof ApiRequestError && err.status === 401) return null
          refusals += 1
          throw err
        }
      }
      const user = await read()
      // An ended session, or another account signed in from another tab: what is on screen and on
      // the device belongs to someone the server no longer recognizes here.
      const known = queryClient.getQueryData<CurrentUser | null>(queryKeys.auth.me())?.id ?? currentAccount()
      if (known && known !== user?.id) dropSession(queryClient)
      // Everything asked while the server was away failed too, and nothing else would ask again.
      else if (user && refusals > 0) void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.auth.root()[0] })
      refusals = 0
      return user
    },
    retry: false,
    staleTime: 5 * 60 * 1000,
    // The browser's idea of being offline says nothing of a server on this machine or this network.
    networkMode: 'always',
    refetchInterval: (query) => query.state.status === 'error' ? Math.min(1000 * 2 ** refusals, MAX_RETRY_MS) : false,
    refetchOnWindowFocus: (query) => query.state.status === 'error' ? 'always' : true,
    refetchOnReconnect: (query) => query.state.status === 'error' ? 'always' : true,
  })
}

export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (credentials: { username: string; password: string }) =>
      api.post<CurrentUser>('/api/auth/login', credentials),
    onSuccess: (user) => {
      queryClient.setQueryData(queryKeys.auth.me(), user)
      // Loaded anonymously for the login page, the instance lacks fields reserved for signed-in users.
      void queryClient.invalidateQueries({ queryKey: queryKeys.system.instance() })
    },
  })
}

export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<void>('/api/auth/logout'),
    onSuccess: () => {
      const user = queryClient.getQueryData<CurrentUser | null>(queryKeys.auth.me())
      if (user) forgetDrafts(user.id)
      forgetAccount()
      forgetToasts()
      forgetKept()
      void forgetLocalStore()
      // Signing in leads back to the address it was asked at, which may not be the next account's.
      window.history.replaceState(null, '', '/')
      /*
       * Set logged-out state on the still-live session query. `queryClient.clear()` would remove it
       * rather than reset it, leaving App's observer attached to a vanished entry with its last
       * result: the app remained logged in with an account the server no longer recognized. Clear
       * everything else so logging into another account cannot briefly show the previous account's
       * projects and conversations.
       */
      queryClient.setQueryData(queryKeys.auth.me(), null)
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.auth.root()[0] })
    },
  })
}

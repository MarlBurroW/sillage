import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { HostLoginAgent, HostLoginDto } from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'

/**
 * The host sign-in of Codex, Grok and Copilot (Claude's lives in `claude-accounts.ts`). Polled
 * every two seconds while a device code waits, since it is confirmed elsewhere; a completed
 * sign-in refreshes usage, which names the plan.
 */

const hostLoginKey = (agent: HostLoginAgent) => ['host-login', agent]
const url = (agent: HostLoginAgent) => `/api/host-logins/${agent}`

export function useHostLogin(agent: HostLoginAgent, enabled = true) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: hostLoginKey(agent),
    queryFn: async () => {
      const status = await api.get<HostLoginDto>(url(agent))
      if (status.login.state === 'done') void queryClient.invalidateQueries({ queryKey: queryKeys.usage.root() })
      return status
    },
    enabled,
    refetchInterval: (query) => (query.state.data?.login.state === 'pending' ? 2000 : false),
    staleTime: 30_000,
  })
}

export function useStartHostLogin(agent: HostLoginAgent) {
  const queryClient = useQueryClient()
  return useMutation({
    // What the last one ended on, still on its way back, would pass for the end of this one.
    onMutate: () => queryClient.cancelQueries({ queryKey: hostLoginKey(agent) }),
    mutationFn: () => api.post<HostLoginDto>(url(agent), {}),
    onSuccess: (status) => queryClient.setQueryData(hostLoginKey(agent), status),
  })
}

export function useCancelHostLogin(agent: HostLoginAgent) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete<void>(url(agent)),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: hostLoginKey(agent) }),
  })
}

/** Rereads what the CLI's home holds, after a sign-in done in a terminal for instance. */
export function useRefreshHostLogin(agent: HostLoginAgent) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => queryClient.refetchQueries({ queryKey: hostLoginKey(agent) }),
  })
}

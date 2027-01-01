import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { MachineGitRequest, MachineGitResult } from '@sillage/protocol'
import { translate } from './i18n'
import { callMachine } from './machines'
import type { RemoteFileScope } from './machine-files'

type Read = Extract<MachineGitRequest, { kind: 'show' | 'diff' }>
type Change = Extract<MachineGitRequest, { kind: 'stage' | 'unstage' | 'commit' }>
export type RemoteGitStatus = Extract<MachineGitResult, { kind: 'status' }>

const problems = {
  noRepo: 'machines.workspace.gitNoRepo', changed: 'machines.workspace.gitChanged',
  tooLarge: 'machines.workspace.gitLarge', operation: 'machines.workspace.gitOperation', failed: 'machines.workspace.gitFailed',
} as const

const key = (scope: RemoteFileScope) => ['machines', 'git', scope.linkId, scope]

async function git<K extends 'history' | 'patch' | 'status' | 'updated'>(
  client: QueryClient, scope: RemoteFileScope, request: MachineGitRequest, kind: K, signal?: AbortSignal,
) {
  const { linkId, ...location } = scope
  const { result } = await callMachine(client, linkId, { action: 'git', ...location, request }, signal)
  if (result.kind === 'error') throw new Error(translate(problems[result.code]))
  if (result.kind !== kind) throw new Error(translate('error.machine_version'))
  return result as Extract<MachineGitResult, { kind: K }>
}

const policy = { retry: false, staleTime: 5000, gcTime: 30_000, refetchOnWindowFocus: true }

export function useRemoteGit(scope: RemoteFileScope) {
  const client = useQueryClient()
  const status = useQuery({
    ...policy, queryKey: [...key(scope), 'status'],
    queryFn: ({ signal }) => git(client, scope, { kind: 'status' }, 'status', signal),
  })
  const refresh = () => client.invalidateQueries({ queryKey: ['machines', 'git', scope.linkId, { projectId: scope.projectId }] })
  const change = useMutation({
    mutationFn: (command: Change) => git(client, scope, command, 'updated'),
    retry: false, gcTime: 0, onSettled: refresh,
  })
  return { status, change, refresh }
}

export function useRemoteCommits(scope: RemoteFileScope) {
  return useInfiniteQuery({
    ...policy, queryKey: [...key(scope), 'history'], initialPageParam: 0,
    queryFn: ({ client, signal, pageParam }) => git(client, scope, { kind: 'history', skip: pageParam }, 'history', signal),
    getNextPageParam: (last, _, at) => last.hasMore && last.commits.length ? at + last.commits.length : undefined,
  })
}

export function useRemotePatch(scope: RemoteFileScope, request: Read) {
  return useQuery({
    ...policy, gcTime: 0, queryKey: [...key(scope), 'patch', request],
    queryFn: ({ client, signal }) => git(client, scope, request, 'patch', signal),
  })
}

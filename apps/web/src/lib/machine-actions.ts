import type { MachineAction, MachineProjectAction } from '@sillage/protocol'
import { queryOptions, skipToken, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createContext, useEffect, useState } from 'react'
import { actionView } from './actions'
import { translate } from './i18n'
import type { RemoteSource } from './machine-activity'
import type { RemoteFileScope } from './machine-files'
import { accessLost, callMachine, machineActivityKey } from './machines'
import { setPanelOpen } from './panel'
import { remoteRoot } from './remote-path'
import { currentAccount } from './persisted-map'
import { pushToast, type ActionRunNotice } from './toasts'

type Request = Extract<MachineAction, { action: 'actions' }>['request']
type Scope = RemoteFileScope & { projectId: string }
type Run = { scope: Scope; id: string; key: string; issued: number; startedAt: number | null }
const watched = ['machines', 'runs'] as const
const actionKey = (scope: Scope) => [...machineActivityKey(scope.linkId), 'actions', scope]
const runKey = (scope: Scope, id: string) => 'remote:' + remoteRoot(scope.linkId, scope.projectId) + '/' + id

const actionError = {
  changed: 'machines.actions.changed', review: 'machines.actions.review', limit: 'machines.actions.limit',
  directory: 'machines.actions.directory', failed: 'machines.actions.failed',
} as const

async function requestAction(client: QueryClient, scope: Scope, name: string, request: Request, signal?: AbortSignal) {
  const { linkId, projectId, sessionId, worktreeId } = scope
  const { result } = await callMachine(client, linkId, { action: 'actions', projectId, sessionId, worktreeId, request }, signal)
  if (result.kind === 'error') throw new Error(translate(actionError[result.code], { name }))
  return result
}

function actionList(scope: Scope, device: string) {
  return queryOptions({
    queryKey: actionKey(scope), gcTime: 0, staleTime: 3000, retry: false,
    queryFn: async ({ client, signal }) => {
      const result = await requestAction(client, scope, device, { kind: 'list' }, signal)
      if (result.kind !== 'list') throw new Error(translate('error.machine_version'))
      return result.rows
    },
  })
}

export function useMachineOutput(scope: Scope, device: string, id: string, live: boolean) {
  return useQuery({
    queryKey: [...actionKey(scope), 'output', id], gcTime: 0, retry: false,
    queryFn: async ({ client, signal }) => {
      const result = await requestAction(client, scope, device, { kind: 'output', id }, signal)
      if (result.kind !== 'output') throw new Error(translate('error.machine_version'))
      return result
    },
    refetchInterval: query => accessLost(query.state.error) ? false : !query.state.error && live ? 1500 : 15_000,
  })
}

export function useProjectActions(location: RemoteFileScope, device: string, enabled: boolean, showPanel: () => void) {
  const client = useQueryClient()
  const scope = location as Scope
  const [picked, pick] = useState<{ scope: Scope; id: string }>()
  const open = (id?: string) => {
    pick(id ? { scope, id } : undefined)
    showPanel()
    setPanelOpen(true)
  }
  const list = useQuery({
    ...actionList(scope, device), enabled: enabled && !!scope.projectId,
    refetchInterval: query => accessLost(query.state.error) ? false
      : query.state.data?.some(row => actionView(row).live) ? 3000 : 15_000,
  })
  const rows = list.error ? [] : list.data ?? []
  const running = rows.filter(row => actionView(row).live).length
  const proposed = rows.some(row => row.status === 'proposed')
  const owner = currentAccount()
  // A draft can move to another worktree while a command is in flight.
  // Keep the reply and the result notification with the original scope.
  const operation = useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: ({ scope, row, op }: { scope: Scope; row: MachineProjectAction; op: 'run' | 'stop' }) =>
      requestAction(client, scope, device, { kind: op, id: row.id, revision: row.revision }),
    onSuccess: (result, { scope, row }) => {
      if (currentAccount() !== owner || (result.kind !== 'run' && result.kind !== 'stop') ||
        (result.kind === 'run' && result.alreadyRunning)) return
      const key = runKey(scope, row.id)
      client.setQueryData<Run[]>(watched, (runs = []) => {
        const rest = runs.filter(run => run.key !== key)
        return result.kind === 'run' ? [...rest, { scope, key, id: row.id, issued: Date.now(), startedAt: result.startedAt }] : rest
      })
    },
    onError: (error, { scope, row }) => {
      if (currentAccount() === owner) pushToast({ kind: 'said', about: runKey(scope, row.id), text: device + ' · ' + row.label + ' — ' + error.message })
    },
    onSettled: (_data, _error, { scope }) => {
      void client.invalidateQueries({ queryKey: actionKey(scope) })
      void client.invalidateQueries({ queryKey: ['machines', 'preview', scope.linkId, scope] })
    },
  })
  const run = (row: MachineProjectAction, op: 'run' | 'stop' = 'run') => {
    if (!operation.isPending) operation.mutate({ scope, row, op })
  }
  return enabled && scope.projectId ? { scope, device, running, proposed, rows, list, run, pending: operation.isPending,
    selected: picked?.scope === scope ? picked.id : undefined, open, back: () => pick(undefined) } : null
}

export const RemoteActionsContext = createContext<ReturnType<typeof useProjectActions>>(null)

// This tab follows only what it launched. A single list per workspace suffices
// even after navigating away. Never fetch terminal contents to report a result.
export function useMachineRunNotices(sources: RemoteSource[], watchIds: string[]) {
  const client = useQueryClient()
  const { data: runs = [] } = useQuery<Run[]>({ queryKey: watched, queryFn: skipToken, gcTime: 0 })
  const allowed = (run: Run) => sources.find(({ link, catalog }) =>
    link.id === run.scope.linkId && link.writable && link.access?.includes('actions') &&
    catalog.projects.some(project => project.id === run.scope.projectId))
  const scopes = new Map<string, { scope: Scope; device: string }>()
  for (const run of runs) {
    const source = allowed(run)
    if (source) scopes.set(JSON.stringify(run.scope), { scope: run.scope, device: source.link.name })
  }
  const keys = [...scopes.keys()]
  const lists = useQueries({ queries: [...scopes.values()].map(({ scope, device }) => ({
    ...actionList(scope, device), refetchInterval: 2000, refetchIntervalInBackground: true,
  })) })
  useEffect(() => {
    const ended = new Set<Run>()
    for (const run of runs) {
      const key = JSON.stringify(run.scope)
      const list = lists[keys.indexOf(key)]
      if (!list) {
        if (!watchIds.includes(run.scope.linkId) || sources.some(source => source.link.id === run.scope.linkId)) ended.add(run)
        continue
      }
      if (accessLost(list.error)) ended.add(run)
      if (list.error || list.dataUpdatedAt < run.issued || !list.data) continue
      const row = list.data.find(item => item.id === run.id)
      const latest = row?.service ?? row?.lastRun
      if (!row || !latest || (run.startedAt !== null && latest.startedAt !== run.startedAt)) {
        ended.add(run)
        continue
      }
      const { live, failed } = actionView(row)
      if (live && row.kind === 'task') continue
      ended.add(run)
      const exitCode = row.lastRun?.exitCode ?? null
      const outcome: ActionRunNotice['outcome'] = row.kind === 'service'
        ? live ? 'serviceStarted' : failed ? 'serviceFailed' : 'serviceStopped'
        : exitCode === null ? 'interrupted' : failed ? 'failed' : 'succeeded'
      const { scope } = run
      const path = remoteRoot(scope.linkId, scope.projectId) + (scope.sessionId ? '/c/' + scope.sessionId : '/new') + '?action=' + row.id
      pushToast({ kind: 'actionRun', actionId: run.key, projectId: scope.projectId, terminalId: null,
        label: row.label, outcome, durationMs: Date.now() - run.issued, exitCode, remote: { path, device: scopes.get(key)!.device } },
      { ttlMs: failed ? 12_000 : 6000 })
    }
    if (ended.size) client.setQueryData<Run[]>(watched, current => current?.filter(run => !ended.has(run)))
  })
}

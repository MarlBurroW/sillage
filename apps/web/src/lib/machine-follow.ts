import { createContext, useContext, useEffect, useRef } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient, type QueryFunctionContext } from '@tanstack/react-query'
import { toastPrefs, type MachineAction, type MachineFollowed } from '@sillage/protocol'
import { machineListFilters, queryKeys } from './query-keys'
import { useUserSettings } from './user-settings'
import { useNearScreen } from './near-screen'
import { useMachineRunNotices } from './machine-actions'
import { accessLost, callMachine, machineActivityKey, useMachineTimeline } from './machines'
import { remoteSessions, transitions, type RemoteSession, type RemoteSource } from './machine-activity'
import { dismissMachineToasts, dismissSaidBy, pushToast } from './toasts'
import { playChime } from './sounds'
import { translate } from './i18n'
import type { RemoteLocation } from './remote-path'

export const followKey = (id: string) => [...machineActivityKey(id), 'follow']

type Directory = 'titles' | 'wall'
interface SessionPage { after?: string; tag?: string; rows: MachineFollowed[] }

async function readAll(id: string, { client, signal, queryKey }: QueryFunctionContext, directory?: Directory, projectId?: string) {
  const cached = directory ? client.getQueryData<SessionPage[]>(queryKey) : undefined
  const pages: SessionPage[] = []
  let count = 0
  let after: string | undefined
  do {
    const last = cached?.[pages.length]
    const known = last?.after === after ? last?.tag : undefined
    const page = await callMachine(client, id, { action: 'follow', after, directory, known, projectId }, signal)
    const rows = page.unchanged && page.tag === known && known && last ? last.rows : page.rows
    if (page.next && (!rows.length || rows.at(-1)?.id !== page.next || page.next <= (after ?? ''))) {
      throw new Error(translate('error.machine_version'))
    }
    pages.push({ rows, after, tag: page.tag })
    count += rows.length
    after = page.next ?? undefined
    if (after && count > 50_000) throw new Error(translate('error.machine_version'))
  } while (after)
  return pages
}

/** One signal covers all the lists in this tab. Coalesce bursts without cancelling
 * the slow read in front of them, or a busy host could starve its own updates. */
function watch(client: QueryClient, id: string) {
  const filters = machineListFilters(id, false)
  const directory = { queryKey: [...machineActivityKey(id), 'directory'], type: 'active' as const }
  let updateDirectory: number | undefined
  let stopped = false
  let dirty = false
  let refreshing = false
  let socket: WebSocket | undefined
  let retry: number | undefined
  let heartbeat: number | undefined
  let backoff = 1000
  let seen = Date.now()
  let disconnected = false
  const refresh = async () => {
    // A long directory read must never hold up a question. The live feed
    // overlays it instantly. Revalidate cold pages separately after the burst.
    if (!updateDirectory && client.getQueryCache().find({ ...directory, exact: false })) {
      updateDirectory = window.setTimeout(() => {
        updateDirectory = undefined
        void client.refetchQueries(directory, { cancelRefetch: false })
      }, 2000)
    }
    dirty = true
    if (refreshing) return
    refreshing = true
    // A server-side change can overtake a read started before the signal. Wait
    // for that read, then make one fresh pass even if the polling timer raced us.
    if (client.isFetching(filters)) await client.refetchQueries(filters, { cancelRefetch: false })
    while (dirty && !stopped) {
      dirty = false
      await client.refetchQueries(filters, { cancelRefetch: false })
    }
    refreshing = false
  }
  const connect = () => {
    if (stopped) return
    window.clearTimeout(retry)
    const wire = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/machines/links/' + id + '/watch')
    socket = wire
    seen = Date.now()
    let received = false
    const guard = () => {
      window.clearTimeout(heartbeat)
      heartbeat = window.setTimeout(() => { if (wire === socket) wire.close() }, 12_000)
    }
    guard()
    wire.onmessage = ({ data }) => {
      if (wire !== socket || stopped) return
      guard()
      received = true
      backoff = 1000
      seen = Date.now()
      if (disconnected) {
        disconnected = false
        // LAN discovery may have updated the address kept by this instance.
        void client.invalidateQueries({ queryKey: queryKeys.machines.list() })
        void client.refetchQueries({
          type: 'active', queryKey: machineActivityKey(id),
          predicate: query => !!query.state.error && !accessLost(query.state.error) &&
            (query.queryKey[3] === 'thread' || query.queryKey[3] === 'glance'),
        }, { cancelRefetch: false })
      }
      if (data === 'sync') void refresh()
    }
    wire.onclose = () => {
      if (stopped || wire !== socket) return
      window.clearTimeout(heartbeat)
      socket = undefined
      disconnected = true
      if (received) void refresh()
      retry = window.setTimeout(connect, backoff)
      backoff = Math.min(30_000, backoff * 2)
    }
  }
  const wake = () => {
    if (document.visibilityState === 'hidden') return
    if (!socket || Date.now() - seen > 7000) {
      socket?.close()
      connect()
    }
    void refresh()
  }
  // A directory read can discover a new address while the previous socket
  // is still timing out or backing off. Reconnect once it is reachable.
  const unlisten = client.getQueryCache().subscribe(event => {
    if (stopped || event.type !== 'updated' || event.action.type !== 'success') return
    const key = machineActivityKey(id)
    if (event.query.queryKey[key.length] !== 'catalog' || key.some((part, i) => event.query.queryKey[i] !== part)) return
    if (disconnected || Date.now() - seen > 7000) {
      socket?.close()
      disconnected = true
      connect()
    }
  })
  connect()
  window.addEventListener('online', wake)
  window.addEventListener('pageshow', wake)
  document.addEventListener('visibilitychange', wake)
  return () => {
    stopped = true
    unlisten()
    window.clearTimeout(updateDirectory)
    window.clearTimeout(retry)
    window.clearTimeout(heartbeat)
    socket?.close()
    window.removeEventListener('online', wake)
    window.removeEventListener('pageshow', wake)
    document.removeEventListener('visibilitychange', wake)
  }
}

/** Mounted once in the shell. A link failing or being added leaves its neighbours alone. */
export function useMachineFollows(sources: RemoteSource[], watchIds: string[], openId?: string) {
  const client = useQueryClient()
  useMachineRunNotices(sources, watchIds)
  const feeds = useQueries({
    queries: sources.map(({ link }) => ({
      queryKey: followKey(link.id), queryFn: (context: QueryFunctionContext) => readAll(link.id, context),
      staleTime: 5000, gcTime: 0, retry: false as const,
      refetchInterval: (q: { state: { error: Error | null } }) => accessLost(q.state.error) ? false : q.state.error ? 5000 : 30_000,
    })),
    combine: queries => queries.map((query, i) => ({
      id: sources[i]!.link.id,
      rows: query.data && !query.error ? remoteSessions(sources[i]!, query.data.flatMap(page => page.rows)) : [],
      ready: !!query.data && !query.error, error: query.error, pending: query.isPending,
    })),
  })
  const watching = useRef(new Map<string, () => void>())
  const ids = watchIds.join(',')
  useEffect(() => {
    const next = new Set(ids.split(',').filter(Boolean))
    for (const [id, stop] of watching.current) if (!next.has(id)) {
      stop()
      watching.current.delete(id)
    }
    for (const id of next) if (!watching.current.has(id)) watching.current.set(id, watch(client, id))
  }, [ids, client])
  useEffect(() => {
    const active = watching.current
    return () => {
      for (const stop of active.values()) stop()
      active.clear()
      dismissMachineToasts(new Set())
    }
  }, [])

  const { data: settings } = useUserSettings()
  const showRequests = settings && toastPrefs(settings).cliRequest
  type Seen = Map<string, Pick<RemoteSession, 'status' | 'marks' | 'statusChangedAt'>>
  const previous = useRef(new Map<string, Seen>())
  useEffect(() => {
    // A stale request to the old address can still fail after reconnect. Keep
    // just the transition markers through a transient outage, never titles or
    // content. A revoked, forgotten or hidden link loses even these markers.
    const next = new Map<string, Seen>()
    for (const id of ids.split(',')) {
      const known = previous.current.get(id)
      if (known) next.set(id, known)
    }
    const waiting = new Set<string>()
    for (const { id, ready, rows, error } of feeds) {
      if (accessLost(error)) next.delete(id)
      if (!ready) continue
      const old = previous.current.get(id)
      next.set(id, new Map(rows.map(({ id, status, marks, statusChangedAt }) => [id, { status, marks, statusChangedAt }])))
      for (const row of rows) if (showRequests && !row.silent && row.status === 'awaiting_input') waiting.add(row.id)
      if (!old) continue
      for (const { row, event } of transitions(old, rows, document.hidden ? undefined : openId)) {
        playChime(event)
        if (showRequests && event === 'attention') pushToast({ kind: 'machineRequest', readOnly: !row.marks, conversationId: row.id,
          title: row.title, device: row.device, project: row.project?.name, path: row.path })
      }
    }
    previous.current = next
    dismissMachineToasts(waiting)
  }, [feeds, openId, showRequests, ids])
  return feeds
}

// Only a custom wall or open search needs older, already read sessions. Fetch
// summaries without sending any view filters or partial search terms to peers.
export function useMachineDirectory(sources: RemoteSource[], linked: RemoteSession[], directory: Directory | undefined) {
  const available = directory ? sources.filter(source => source.catalog.directory === 1) : []
  return useQueries({
    queries: available.map(({ link }) => ({
      queryKey: [...machineActivityKey(link.id), 'directory', directory], retry: false as const,
      queryFn: (context: QueryFunctionContext) => readAll(link.id, context, directory),
      staleTime: 5000, gcTime: 0, refetchInterval: 60_000,
    })),
    combine: queries => {
      const byId = new Map<string, RemoteSession>()
      const failed: string[] = []
      queries.forEach(({ data, error }, i) => {
        const source = available[i]!
        if (error) failed.push(source.link.name)
        else if (data) for (const row of remoteSessions(source, data.flatMap(page => page.rows))) byId.set(row.id, row)
      })
      // An active session is available even while an older page is on its way.
      for (const row of linked) byId.set(row.id, row)
      return { rows: [...byId.values()], failed, pending: queries.some(query => query.isPending) }
    },
  })
}

export const RemoteReferences = createContext<{
  linkId: string; projectId: string; root: string; device: string; project: string; sessionId?: string
} | null>(null)

const projectTitles = (pages: SessionPage[]) => new Map(pages.flatMap(page => page.rows.map(row => [row.id, row] as const)))

// The picker and the links in messages share a project directory. A normal
// thread without references never needs it. Never query local sessions here.
export function useRemoteReferences(needed: boolean) {
  const scope = useContext(RemoteReferences)
  const { linkId, projectId } = scope ?? {}
  const index = useQuery({
    queryKey: [...machineActivityKey(linkId ?? ''), 'directory', 'titles', projectId],
    queryFn: context => readAll(linkId!, context, 'titles', projectId), select: projectTitles,
    enabled: needed && !!scope, staleTime: 30_000, gcTime: 0, retry: false,
  })
  return { scope, sessions: scope && !index.error ? index.data : undefined, loading: !!scope && needed && index.isPending, error: index.error }
}

// Keep a card current without opening a long poll per tile. A change to one
// conversation should never refresh every visible journal on the same host.
export function useMachineGlance(row: RemoteSession, enabled: boolean, heading: string | null) {
  const element = useRef<HTMLDivElement>(null)
  const near = useNearScreen(element)
  const active = near && enabled
  const live = useMachineTimeline(row.remote, active, true)
  // Two simultaneous requests can hide a third card. Once its heading and
  // some of the request are in view, the card itself is the alert. Leave the
  // unread cursor alone, and keep alerts behind a foreground conversation.
  useEffect(() => {
    if (!near || !heading || row.status !== 'awaiting_input') return
    const head = element.current?.querySelector(heading)
    if (!head) return
    const seen = new IntersectionObserver(entries => {
      if ((entries.at(-1)?.intersectionRatio ?? 0) < 0.9 || document.hidden || head.closest('[inert],[aria-hidden=true]')) return
      dismissSaidBy(row.id)
      seen.disconnect()
    }, { threshold: 0.9, rootMargin: '0px 0px -80px' })
    seen.observe(head)
    return () => seen.disconnect()
  }, [near, heading, row.id, row.status, row.statusChangedAt, row.marks?.unreadAt])
  const { refetch } = live.read
  const snapshot = [row.id, row.status, row.updatedAt, row.background].join('/')
  const last = useRef(snapshot)
  useEffect(() => {
    if (active && last.current !== snapshot) void refetch()
    last.current = snapshot
  }, [active, refetch, snapshot])
  return { element, live }
}

type Change = Extract<MachineAction, { action: 'mark' }>['change']

export function useMachineMark({ quiet = false } = {}) {
  const client = useQueryClient()
  return useMutation({
    retry: false, gcTime: 0, networkMode: 'always',
    mutationFn: ({ location, change }: { location: RemoteLocation; change: Change }) =>
      callMachine(client, location.linkId, { action: 'mark', id: location.sessionId!, projectId: location.projectId, change }),
    onError: (error, { location }) => {
      if (!quiet) pushToast({ kind: 'said', about: 'machine-mark:' + location.linkId, text: error.message })
    },
    onSuccess: (_, { location: { linkId } }) => {
      void client.invalidateQueries({ queryKey: followKey(linkId) })
      void client.invalidateQueries({ queryKey: [...machineActivityKey(linkId), 'sessions'] })
    },
  })
}

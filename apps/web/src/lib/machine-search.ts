import { useQueries, type QueryFunctionContext } from '@tanstack/react-query'
import { SEARCH_MIN_QUERY, type MachineReply } from '@sillage/protocol'
import { useMemo, useRef, useState } from 'react'
import { callMachine } from './machines'
import { queryKeys } from './query-keys'
import { useMachineDirectory } from './machine-follow'
import { remoteRoot } from './remote-path'
import type { RemoteSession, RemoteSource } from './machine-activity'

interface Search {
  query: string
  ids: string[]
  run: number
}

export type MessageMatch = MachineReply<'find'>['matches'][number]

/** Titles already belong to this account's directory. A full-text query, on
 * the other hand, can contain private text intended for only one machine.
 * Send just the confirmed phrase once, never the keystrokes that follow. */
export function useMachineSearch(sources: RemoteSource[], linked: RemoteSession[], query: string | null) {
  const directory = useMachineDirectory(sources, linked, query ? 'titles' : undefined)
  const [submitted, setSubmitted] = useState<Search | null>(null)
  const next = useRef(0)
  const links = query && query.length >= SEARCH_MIN_QUERY
    ? sources.flatMap(({ link, catalog }) => catalog.directory === 1 ? [link] : []) : []
  const active = submitted && submitted.query === query ? submitted : null
  if (submitted && !active) setSubmitted(null)
  const targets = links.filter(link => active?.ids.includes(link.id))
  const { found, pending, failed } = useQueries({
    queries: targets.map(link => ({
      queryKey: [...queryKeys.machines.root(), 'find', link.id, active!.run, query],
      queryFn: ({ client, signal }: QueryFunctionContext) => callMachine(client, link.id, { action: 'find', query: active!.query }, signal),
      gcTime: 0, staleTime: Infinity, retry: false as const, refetchOnWindowFocus: false, refetchOnReconnect: false,
    })),
    combine: queries => ({
      pending: queries.some(q => q.isPending),
      failed: queries.flatMap((q, i) => q.error ? [targets[i]!.name] : []),
      found: queries.flatMap((q, i) => !q.error && q.data ? q.data.matches.map(match => ({
        match, id: 'remote:' + remoteRoot(targets[i]!.id, match.projectId) + '/c/' + match.conversationId,
      })) : []),
    }),
  })
  const hits = useMemo(() => {
    const byId = new Map(directory.rows.map(row => [row.id, row]))
    return found.flatMap(({ id, match }) => {
      const session = byId.get(id)
      if (!session) return []
      byId.delete(id) // One excerpt per session, as on this instance.
      return [{ session, match }]
    })
  }, [directory.rows, found])
  return {
    sessions: directory.rows, hits, links,
    pending: pending || directory.pending, failed: [...new Set([...failed, ...directory.failed])],
    searched: targets.length > 0,
    search: (ids: string[]) => { if (query) setSubmitted({ ids, query, run: ++next.current }) },
  }
}

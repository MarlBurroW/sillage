import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import type { QuotaSubject, QuotasDto } from '@sillage/protocol'
import { api } from './api'
import { usageQuery } from './usage'
import { queryKeys } from './query-keys'

/** A little past the server's own cache (5 min): earlier, a read would only get the same figure back. */
const STALE_MS = 6 * 60_000
/** A login that failed to answer is not asked again at each refresh: a broken CLI would spawn in a loop. */
const RETRY_AFTER_FAILURE_MS = 15 * 60_000

const subjectKey = (subject: Pick<QuotaSubject, 'agent' | 'account'>) => `${subject.agent}:${subject.account ?? ''}`

/**
 * A free read is due when the account was never read, or its last read is older than the cache: a
 * session's figure covers only the window it draws on, so it does not replace a read.
 */
function due(subject: QuotaSubject, failedHere: number | undefined, now: number): boolean {
  if (subject.readCost !== 'free') return false
  const failedAt = Math.max(subject.failedAt ?? 0, failedHere ?? 0)
  if (now - failedAt < RETRY_AFTER_FAILURE_MS) return false
  return subject.readAt === null || now - subject.readAt > STALE_MS
}

/**
 * The quotas the account can draw on, as the server last knew them. Polling costs nothing: the
 * server answers from memory, fed by sessions and by any usage read.
 *
 * While mounted, accounts whose read is free (CLI logins, Codex, Grok, Copilot, Antigravity) are
 * read when their figure is missing or old, one at a time. A Claude subscription token is never
 * read here: its only read is a model turn, so its figure comes from its sessions, or from the
 * usage panel when someone opens it.
 */
export function useQuotas(enabled = true) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.quotas.root(),
    queryFn: () => api.get<QuotasDto>('/api/quotas'),
    enabled,
    refetchInterval: enabled ? 30_000 : false,
  })
  const reading = useRef(false)
  const failed = useRef(new Map<string, number>())
  const subjects = query.data?.subjects

  useEffect(() => {
    if (!enabled || !subjects || reading.current) return
    const now = Date.now()
    const next = subjects.find((subject) => due(subject, failed.current.get(subjectKey(subject)), now))
    if (!next) return
    reading.current = true
    void queryClient.fetchQuery({ ...usageQuery(next.agent, next.account), staleTime: 0, retry: false })
      .catch(() => { failed.current.set(subjectKey(next), Date.now()) })
      .finally(() => {
        reading.current = false
        void queryClient.invalidateQueries({ queryKey: queryKeys.quotas.root() })
      })
  }, [enabled, subjects, queryClient])

  return query
}

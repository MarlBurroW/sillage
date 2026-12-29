import { useCallback, useEffect, useMemo, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { NavigateFunction } from 'react-router-dom'
import { NOTIFICATIONS_PATH, notificationPath, zoneDay } from '@sillage/protocol'
import type { DeleteNotificationsBody, DeleteNotificationsResult, MarkNotificationsReadBody, MuteNotificationsBody, NotificationDetailDto, NotificationDto, NotificationInboxDto, NotificationListFilter, NotificationMutesDto, NotificationPageDto, NotificationSendersDto, NotificationSource } from '@sillage/protocol'
import { api } from './api'
import { homeTimeZone } from './dates'
import { useCurrentUser } from './session'
import { wsClient } from './ws-client'
import { queryKeys } from './query-keys'

/** Keyed by account: a shared browser that switches accounts must not show the previous one's rows. */
const notificationsKey = (userId: string | undefined) => ['notifications', userId]

/**
 * Messages still to read, which the rail's Notifications entry counts. Refetched on the server's
 * change signal, and every minute as a fallback: a deleted task settles its warning without a
 * live signal.
 */
export function useNotificationInbox() {
  const { data: user } = useCurrentUser()
  return useQuery({
    queryKey: [...notificationsKey(user?.id), 'inbox'],
    queryFn: async () => (await api.get<NotificationInboxDto>('/api/notifications/inbox')).notifications,
    enabled: Boolean(user),
    staleTime: 15_000,
    refetchInterval: 60_000,
  })
}

/** What a list keeps of the messages: one sender's, one sort of them. Both are in its address. */
export interface NotificationScope {
  sender: string | null
  filter: NotificationListFilter | null
}

const EVERYTHING: NotificationScope = { sender: null, filter: null }

/** The list with this scope, or one of its messages open beside it. */
export function notificationsPath({ sender, filter }: NotificationScope, id?: string): string {
  const params = new URLSearchParams()
  if (sender) params.set('from', sender)
  if (filter) params.set('show', filter)
  const search = params.toString()
  return `${id ? notificationPath(id) : NOTIFICATIONS_PATH}${search && `?${search}`}`
}

/** The account's messages, latest first, one page at a time. Questions stay in Activity. */
export function useNotificationHistory({ sender, filter }: NotificationScope = EVERYTHING) {
  const { data: user } = useCurrentUser()
  return useInfiniteQuery({
    queryKey: [...notificationsKey(user?.id), 'history', sender, filter],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams()
      if (sender) params.set('sender', sender)
      if (filter) params.set('filter', filter)
      if (pageParam) params.set('cursor', pageParam)
      const search = params.toString()
      return api.get<NotificationPageDto>(`/api/notifications${search && `?${search}`}`)
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: Boolean(user),
  })
}

/**
 * Its next page. The list is read again at each message that comes or is read, which calls off a page
 * on its way without a word: it is asked for once that is over, or the press would be lost.
 */
export async function showOlder(history: ReturnType<typeof useNotificationHistory>): Promise<void> {
  const shown = history.data?.pages.length ?? 0
  for (let tries = 0; tries < 4; tries += 1) {
    const { data, hasNextPage, isError } = await history.fetchNextPage({ cancelRefetch: false })
    if (isError || !hasNextPage || (data?.pages.length ?? 0) > shown) return
  }
}

/** Who the account's messages come from, with what is left of each, over the whole history. */
export function useNotificationSenders() {
  const { data: user } = useCurrentUser()
  return useQuery({
    queryKey: [...notificationsKey(user?.id), 'senders'],
    queryFn: async () => (await api.get<NotificationSendersDto>('/api/notifications/senders')).senders,
    enabled: Boolean(user),
    staleTime: 15_000,
  })
}

const NONE: NotificationDto[] = []

/** What was shown and has been read since, in its place among what is still to read. */
export function keepShown(shown: NotificationDto[], now: NotificationDto[]): NotificationDto[] {
  const still = new Set(now.map(({ id }) => id))
  const gone = shown.filter(({ id }) => !still.has(id)).map((entry) => (isUnread(entry) ? { ...entry, readAt: Date.now() } : entry))
  return gone.length ? [...now, ...gone].sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1)) : now
}

/**
 * The messages of a list as its page shows them. Among those to read, one that has just been read
 * keeps its line as long as one stays in that list: opening a message would otherwise take away the
 * line one opened it from, and move all the others.
 */
export function useShownNotifications(scope: NotificationScope) {
  const history = useNotificationHistory(scope)
  const { data } = history
  const now = useMemo(() => data?.pages.flatMap((page) => page.notifications) ?? NONE, [data])
  const view = `${scope.sender ?? ''} ${scope.filter ?? ''}`
  const [held, setHeld] = useState({ view, now, rows: now })
  let { rows } = held
  if (held.view !== view || held.now !== now) {
    rows = scope.filter === 'unread' && held.view === view ? keepShown(held.rows, now) : now
    setHeld({ view, now, rows })
  }
  /** Deleted, or read all at once: their lines go now. */
  const drop = useCallback((leaves: (entry: NotificationDto) => boolean) => {
    setHeld((last) => ({ ...last, rows: last.rows.filter((entry) => !leaves(entry)) }))
  }, [])
  return { history, rows, drop }
}

export type DayGroup = 'today' | 'yesterday' | 'week' | 'older'

/** Which part of the list a day belongs to. The week starts on Monday. */
export function dayGroupOf(at: number, now = Date.now(), zone = homeTimeZone()): DayGroup {
  const today = zoneDay(now, zone)
  const day = zoneDay(at, zone)
  if (day >= today) return 'today'
  if (day === today - 1) return 'yesterday'
  // Day 0, the first of January 1970, was a Thursday.
  return day >= today - ((today + 3) % 7) ? 'week' : 'older'
}

/** A list already in order, cut where the day group changes. */
export function groupByDay(notifications: NotificationDto[], now = Date.now()): { group: DayGroup; rows: NotificationDto[] }[] {
  const groups: { group: DayGroup; rows: NotificationDto[] }[] = []
  for (const entry of notifications) {
    const group = dayGroupOf(entry.updatedAt, now)
    const last = groups.at(-1)
    if (last?.group === group) last.rows.push(entry)
    else groups.push({ group, rows: [entry] })
  }
  return groups
}

/** Marks notifications read: they stop counting and stay in the list. */
export function useMarkNotificationsRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: MarkNotificationsReadBody) => api.post<void>('/api/notifications/read', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })
}

/** Presses a notification's button on the server. A reply answers a decision, so decisions reread too. */
export function useNotificationAction() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, actionId }: { id: string; actionId: string }) => api.post<NotificationDto>(`/api/notifications/${encodeURIComponent(id)}/actions/${encodeURIComponent(actionId)}`),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.decisions.root() }),
    ]),
  })
}

/** One notification for its page, with how many listed messages its source sent; it may sit past the list's first page. */
export function useNotification(id: string | null) {
  const { data: user } = useCurrentUser()
  return useQuery({
    queryKey: [...notificationsKey(user?.id), 'one', id],
    queryFn: () => api.get<NotificationDetailDto>(`/api/notifications/${encodeURIComponent(id!)}`),
    enabled: Boolean(user && id),
    retry: false,
  })
}

/** Deletes messages from the account's list, their files with them. */
export function useDeleteNotifications() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: DeleteNotificationsBody) => api.post<DeleteNotificationsResult>('/api/notifications/delete', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })
}

/** Where a deletion leaves on a phone: the list, with nothing opened. */
export function leaveAfterDelete(navigate: NavigateFunction): void {
  navigate(NOTIFICATIONS_PATH, { replace: true })
}

/** Sources this account silenced: their notifications stay in the history and interrupt nothing. */
export function useNotificationMutes() {
  const { data: user } = useCurrentUser()
  return useQuery({
    queryKey: [...notificationsKey(user?.id), 'mutes'],
    queryFn: async () => (await api.get<NotificationMutesDto>('/api/notifications/mutes')).mutes,
    enabled: Boolean(user),
    staleTime: 60_000,
  })
}

/**
 * Whether a source is silenced, as a test. Its messages stay listed and count as nothing to read,
 * as the server's count already does.
 */
export function useIsMuted(): (source: NotificationSource) => boolean {
  const { data: mutes } = useNotificationMutes()
  return useCallback(
    (source: NotificationSource) => mutes?.some((mute) => mute.source.type === source.type && mute.source.id === source.id) ?? false,
    [mutes],
  )
}

/** Still asks for a look: neither read nor settled by its source since. */
export function isUnread(notification: NotificationDto): boolean {
  return notification.readAt === null && notification.resolvedAt === null
}

export function useSetNotificationMute() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: MuteNotificationsBody) => api.put<void>('/api/notifications/mutes', body),
    // The rail's count follows the mutes too.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })
}

/** Silences or restores the task behind a message. Null for a source that has no such switch: only tasks and automations do. */
export function useSourceMute(source: NotificationSource | null): { muted: boolean; busy: boolean; toggle: () => void } | null {
  const isMuted = useIsMuted()
  const { data: known } = useNotificationMutes()
  const setMute = useSetNotificationMute()
  if (source?.type !== 'schedule' || !known) return null
  const muted = isMuted(source)
  return { muted, busy: setMute.isPending, toggle: () => setMute.mutate({ source: { type: 'schedule', id: source.id }, muted: !muted }) }
}

/** Follows server-pushed changes: a new notification, one read on another device, a source settled. */
export function useNotificationsLive(): void {
  const queryClient = useQueryClient()
  useEffect(
    () => wsClient.onNotificationsChanged(() => void queryClient.invalidateQueries({ queryKey: ['notifications'] })),
    [queryClient],
  )
}

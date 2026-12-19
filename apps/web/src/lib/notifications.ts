import { useCallback, useEffect } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { NavigateFunction } from 'react-router-dom'
import { NOTIFICATIONS_PATH } from '@sillage/protocol'
import type { DeleteNotificationsBody, DeleteNotificationsResult, MarkNotificationsReadBody, MuteNotificationsBody, NotificationDetailDto, NotificationDto, NotificationInboxDto, NotificationMutesDto, NotificationPageDto, NotificationSource } from '@sillage/protocol'
import { api } from './api'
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

/** The account's messages, latest first, one page at a time. Questions stay in Activity. */
export function useNotificationHistory() {
  const { data: user } = useCurrentUser()
  return useInfiniteQuery({
    queryKey: [...notificationsKey(user?.id), 'history'],
    queryFn: ({ pageParam }) => api.get<NotificationPageDto>(`/api/notifications${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: Boolean(user),
  })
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

/**
 * Where a deletion leaves: the Notifications space with nothing opened. Entering it opens the newest
 * unread message, which would then be read without being chosen.
 */
export function leaveAfterDelete(navigate: NavigateFunction): void {
  navigate(NOTIFICATIONS_PATH, { replace: true, state: { picked: false } })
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

/** Follows server-pushed changes: a new notification, one read on another device, a source settled. */
export function useNotificationsLive(): void {
  const queryClient = useQueryClient()
  useEffect(
    () => wsClient.onNotificationsChanged(() => void queryClient.invalidateQueries({ queryKey: ['notifications'] })),
    [queryClient],
  )
}

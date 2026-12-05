import { useEffect } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MarkNotificationsReadBody, MuteNotificationsBody, NotificationDto, NotificationInboxDto, NotificationMutesDto, NotificationPageDto } from '@sillage/protocol'
import { api } from './api'
import { useCurrentUser } from './session'
import { wsClient } from './ws-client'

/** Keyed by account: a shared browser that switches accounts must not show the previous one's rows. */
const notificationsKey = (userId: string | undefined) => ['notifications', userId]

/**
 * Unread notifications Activity lists as rows. Refetched on the server's change signal, and every
 * minute as a fallback: a deleted task settles its warning without a live signal.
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

/** The account's notification history, latest first, one page at a time. */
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

/** Marks notifications read: they leave Activity and stay in the history. */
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
      queryClient.invalidateQueries({ queryKey: ['decisions'] }),
    ]),
  })
}

/** One notification, for a button pressed on a system notification: it may sit past the history's first page. */
export function useNotification(id: string | null) {
  const { data: user } = useCurrentUser()
  return useQuery({
    queryKey: [...notificationsKey(user?.id), 'one', id],
    queryFn: () => api.get<NotificationDto>(`/api/notifications/${encodeURIComponent(id!)}`),
    enabled: Boolean(user && id),
    retry: false,
  })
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

export function useSetNotificationMute() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: MuteNotificationsBody) => api.put<void>('/api/notifications/mutes', body),
    // Activity's rows follow the mutes too.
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

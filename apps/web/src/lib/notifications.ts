import { useEffect } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MarkNotificationsReadBody, NotificationInboxDto, NotificationPageDto } from '@sillage/protocol'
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

/** Follows server-pushed changes: a new notification, one read on another device, a source settled. */
export function useNotificationsLive(): void {
  const queryClient = useQueryClient()
  useEffect(
    () => wsClient.onNotificationsChanged(() => void queryClient.invalidateQueries({ queryKey: ['notifications'] })),
    [queryClient],
  )
}

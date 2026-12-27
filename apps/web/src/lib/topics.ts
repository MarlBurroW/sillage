import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ConversationDto, TopicDto, UserSettingsDto } from '@sillage/protocol'
import { useEffect } from 'react'
import { api } from './api'
import { useUserSettings } from './user-settings'
import { queryKeys } from './query-keys'

/**
 * A project's topics: named, coloured groups of its sessions and cards. The session list, the
 * board, the draft page and the palette all read them here; each decides how to show them.
 */

const topicsOf = (projectId: string) => ({
  queryKey: queryKeys.topics.ofProject(projectId),
  queryFn: () => api.get<TopicDto[]>(`/api/projects/${projectId}/topics`),
  staleTime: 15_000,
})

/** Headings in their order. Agents create topics while working, so they refresh with the lists. */
export function useTopics(projectId: string | null | undefined) {
  return useQuery({ ...topicsOf(projectId ?? ''), enabled: Boolean(projectId) })
}

/** The headings of the projects a tap away, so that the next one shows in its groups at once. */
export function usePrefetchTopics(projectIds: readonly string[]) {
  const queryClient = useQueryClient()
  const wanted = projectIds.join(' ')
  useEffect(() => {
    const timer = setTimeout(() => {
      // Only what is not known yet: what is refreshes as it opens.
      for (const id of wanted.split(' ').filter(Boolean)) void queryClient.prefetchQuery({ ...topicsOf(id), staleTime: Infinity })
    }, 1_000)
    return () => clearTimeout(timer)
  }, [wanted, queryClient])
}

/** Every change answers with the project's topics; cards show their topic, so they are reread too. */
function useTopicsMutation<T>(projectId: string, request: (input: T) => Promise<TopicDto[]>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: (topics) => {
      queryClient.setQueryData(queryKeys.topics.ofProject(projectId), topics)
      void queryClient.invalidateQueries({ queryKey: queryKeys.cards.ofProject(projectId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
    },
  })
}

export function useCreateTopic(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; color?: string }) => api.post<TopicDto>(`/api/projects/${projectId}/topics`, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.topics.ofProject(projectId) }),
  })
}

export function useUpdateTopic(projectId: string) {
  return useTopicsMutation(projectId, ({ id, ...patch }: { id: string; name?: string; color?: string }) =>
    api.patch<TopicDto[]>(`/api/topics/${id}`, patch))
}

/** Deleting a topic frees its sessions and cards; nothing else goes. */
export function useDeleteTopic(projectId: string) {
  return useTopicsMutation(projectId, (id: string) => api.delete<TopicDto[]>(`/api/topics/${id}`))
}

/** Heading order, applied at once: waiting for the reply would make the heading jump back. */
export function useReorderTopics(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => api.post<TopicDto[]>(`/api/projects/${projectId}/topics/order`, { ids }),
    onMutate: (ids) => {
      const previous = queryClient.getQueryData<TopicDto[]>(queryKeys.topics.ofProject(projectId))
      if (previous) {
        const byId = new Map(previous.map((topic) => [topic.id, topic]))
        queryClient.setQueryData(queryKeys.topics.ofProject(projectId), ids.map((id, position) => ({ ...byId.get(id)!, position })).filter((topic) => topic.id))
      }
      return { previous }
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.topics.ofProject(projectId), context.previous)
    },
    onSuccess: (topics) => queryClient.setQueryData(queryKeys.topics.ofProject(projectId), topics),
  })
}

/**
 * Files a session under a topic, or outside every topic with `null`. Applied to the list before
 * the reply, like a drag: the row must land where it was dropped.
 */
export function useSetConversationTopic() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, topicId }: { id: string; topicId: string | null }) => api.put<void>(`/api/conversations/${id}/topic`, { topicId }),
    onMutate: async ({ id, topicId }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.conversations.visible() })
      const previous = queryClient.getQueryData<ConversationDto[]>(queryKeys.conversations.visible())
      if (previous) queryClient.setQueryData(queryKeys.conversations.visible(), previous.map((entry) => (entry.id === id ? { ...entry, topicId } : entry)))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.conversations.visible(), context.previous)
    },
    onSettled: (_result, _error, { id }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation.detail(id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.cards.root() })
    },
  })
}

/**
 * Topics this account folded. Personal, unlike the topics: one member folding "On call" leaves it
 * open for the others. Applied before the reply, like collapsed projects.
 */
export function useFoldedTopics() {
  const queryClient = useQueryClient()
  const { data: settings } = useUserSettings()
  const folded = new Set(settings?.collapsedTopics ?? [])
  const update = useMutation({
    mutationFn: (collapsedTopics: string[]) => api.patch<UserSettingsDto>('/api/me/settings', { collapsedTopics }),
    onMutate: async (collapsedTopics) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, collapsedTopics })
      return { previous }
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (next) => queryClient.setQueryData(queryKeys.userSettings.root(), next),
  })
  const setFolded = (topicId: string, value: boolean) => {
    const next = new Set(folded)
    if (value) next.add(topicId)
    else next.delete(topicId)
    update.mutate([...next])
  }
  return { folded, setFolded }
}

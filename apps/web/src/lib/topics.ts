import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ConversationDto, TopicDto, UserSettingsDto } from '@sillage/protocol'
import { api } from './api'
import { USER_SETTINGS_KEY, useUserSettings } from './user-settings'

/**
 * A project's topics: named, coloured groups of its sessions and cards. The session list, the
 * board, the draft page and the palette all read them here; each decides how to show them.
 */

const topicsKey = (projectId: string) => ['topics', projectId]
const ALL_CONVERSATIONS_KEY = ['conversations', 'all']

/** Headings in their order. Agents create topics while working, so they refresh with the lists. */
export function useTopics(projectId: string | null | undefined) {
  return useQuery({
    queryKey: topicsKey(projectId ?? ''),
    queryFn: () => api.get<TopicDto[]>(`/api/projects/${projectId}/topics`),
    enabled: Boolean(projectId),
    staleTime: 15_000,
  })
}

/** Every change answers with the project's topics; cards show their topic, so they are reread too. */
function useTopicsMutation<T>(projectId: string, request: (input: T) => Promise<TopicDto[]>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: (topics) => {
      queryClient.setQueryData(topicsKey(projectId), topics)
      void queryClient.invalidateQueries({ queryKey: ['cards', projectId] })
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
    },
  })
}

export function useCreateTopic(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; color?: string }) => api.post<TopicDto>(`/api/projects/${projectId}/topics`, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: topicsKey(projectId) }),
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
      const previous = queryClient.getQueryData<TopicDto[]>(topicsKey(projectId))
      if (previous) {
        const byId = new Map(previous.map((topic) => [topic.id, topic]))
        queryClient.setQueryData(topicsKey(projectId), ids.map((id, position) => ({ ...byId.get(id)!, position })).filter((topic) => topic.id))
      }
      return { previous }
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(topicsKey(projectId), context.previous)
    },
    onSuccess: (topics) => queryClient.setQueryData(topicsKey(projectId), topics),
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
      await queryClient.cancelQueries({ queryKey: ALL_CONVERSATIONS_KEY })
      const previous = queryClient.getQueryData<ConversationDto[]>(ALL_CONVERSATIONS_KEY)
      if (previous) queryClient.setQueryData(ALL_CONVERSATIONS_KEY, previous.map((entry) => (entry.id === id ? { ...entry, topicId } : entry)))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(ALL_CONVERSATIONS_KEY, context.previous)
    },
    onSettled: (_result, _error, { id }) => {
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
      void queryClient.invalidateQueries({ queryKey: ['conversation', id] })
      void queryClient.invalidateQueries({ queryKey: ['cards'] })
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
      await queryClient.cancelQueries({ queryKey: USER_SETTINGS_KEY })
      const previous = queryClient.getQueryData<UserSettingsDto>(USER_SETTINGS_KEY)
      if (previous) queryClient.setQueryData(USER_SETTINGS_KEY, { ...previous, collapsedTopics })
      return { previous }
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(USER_SETTINGS_KEY, context.previous)
    },
    onSuccess: (next) => queryClient.setQueryData(USER_SETTINGS_KEY, next),
  })
  const setFolded = (topicId: string, value: boolean) => {
    const next = new Set(folded)
    if (value) next.add(topicId)
    else next.delete(topicId)
    update.mutate([...next])
  }
  return { folded, setFolded }
}

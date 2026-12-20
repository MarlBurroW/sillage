import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  ConversationDto, PullRequestProjectDto, PullRequestSettings, PullRequestSettingsPatch,
  PullRequestWatchAction, PullRequestWatchDto,
} from '@sillage/protocol'
import { api } from './api'
import { useFeature } from './features'
import { queryKeys } from './query-keys'

const settingsKey = queryKeys.pullRequestPolicies.ofProject
const settingsPath = (id: string) => `/api/projects/${id}/pull-requests`
const watches = queryKeys.pullRequestWatches.root()
const path = '/api/pull-request-watches'

export function usePullRequestProject(projectId: string, enabled = true) {
  const available = useFeature('pullRequestWatch')
  return useQuery({
    queryKey: settingsKey(projectId),
    queryFn: ({ signal }) => api.get<PullRequestProjectDto>(settingsPath(projectId), signal),
    enabled: available && enabled && !!projectId,
    staleTime: 15_000,
  })
}

export function useUpdatePullRequestSettings(projectId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (patch: PullRequestSettingsPatch) => api.patch<PullRequestSettings>(settingsPath(projectId), patch),
    onSuccess: (settings) => client.setQueryData<PullRequestProjectDto>(
      settingsKey(projectId), (project) => project && { ...project, settings },
    ),
  })
}

export function watching(watch: PullRequestWatchDto) {
  return watch.state === 'active' || watch.state === 'paused'
}

export function usePullRequests(filter: { conversationId?: string; projectId?: string }, enabled = true) {
  const available = useFeature('pullRequestWatch')
  return useQuery({
    queryKey: queryKeys.pullRequestWatches.list(filter),
    queryFn: ({ signal }) => api.get<PullRequestWatchDto[]>(`${path}?${new URLSearchParams(filter)}`, signal),
    enabled: available && enabled,
    staleTime: 5_000,
  })
}

export function useSessionPullRequests(conversation: ConversationDto) {
  const enabled = useFeature('pullRequestWatch') && conversation.isOwner && !!conversation.projectId
  const { data } = usePullRequests({ conversationId: conversation.id }, enabled)
  return enabled ? data : undefined
}

export function useWatchPullRequest() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (request: { projectId: string; conversationId: string; url: string }) => api.post<{ id: string }>(path, request),
    onSuccess: () => client.invalidateQueries({ queryKey: watches }),
  })
}

export function useChangePullRequestWatch() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: PullRequestWatchAction }) =>
      api.patch<void>(`${path}/${id}`, { action }),
    onSuccess: () => client.invalidateQueries({ queryKey: watches }),
  })
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ConversationDto, PersonalWorkspaceDto } from '@sillage/protocol'
import { api } from './api'
import type { CreateProjectInput } from './projects'
import { queryKeys } from './query-keys'

export function usePersonalWorkspaces() {
  return useQuery({ queryKey: ['personal-workspaces'], queryFn: () => api.get<PersonalWorkspaceDto[]>('/api/discussions/workspaces') })
}

export const discussionFolderPath = (id: string) => `/discussions/files/${id}`

/** A folder bears the name of the discussion it serves; its own, given when it was made, once that one is gone. */
export const folderName = ({ name, conversations }: Pick<PersonalWorkspaceDto, 'name' | 'conversations'>) => conversations[0]?.title || name

export function useDeletePersonalWorkspace() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/personal-workspaces/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['personal-workspaces'] }),
  })
}

export function useContinueInProject(conversationId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { project: CreateProjectInput; mode: 'move' | 'brief'; allowShared?: boolean; brief?: string; files: string[]; prompt?: string }) =>
      api.post<ConversationDto>(`/api/conversations/${conversationId}/project`, input),
    onSuccess: async () => {
      await Promise.all([queryKeys.projects.root(), queryKeys.conversations.root(), queryKeys.conversation.detail(conversationId), queryKeys.userSettings.root()].map((queryKey) => client.invalidateQueries({ queryKey })))
    },
  })
}

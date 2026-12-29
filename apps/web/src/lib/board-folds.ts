import { useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { CardColumn, UserSettingsDto } from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'
import { useUserSettings } from './user-settings'

/** A board nobody arranged: what was given up is kept, out of the way. */
export const FIRST_FOLDS: readonly CardColumn[] = ['abandoned']

/**
 * The lanes a person folded on a board, and what folds or unfolds one. Kept with the account, as the
 * order of the cards is: a way to read the board, on every computer one opens it from.
 */
export function useBoardFolds(projectId: string): { folded: readonly CardColumn[]; fold: (column: CardColumn, folded: boolean) => void } {
  const client = useQueryClient()
  const { data } = useUserSettings()
  const folded = data?.boardFolds?.[projectId] ?? FIRST_FOLDS
  const { mutate } = useMutation({
    mutationFn: (next: CardColumn[]) => api.patch<UserSettingsDto>('/api/me/settings', { boardFolds: { projectId, folded: next } }),
    // At once: a lane that waited for the server would open under the pointer once it has left.
    onMutate: async (next) => {
      await client.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = client.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) client.setQueryData(queryKeys.userSettings.root(), { ...previous, boardFolds: { ...previous.boardFolds, [projectId]: next } })
      return { previous }
    },
    onError: (_error, _next, context) => {
      if (context?.previous) client.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => client.setQueryData(queryKeys.userSettings.root(), settings),
  })
  const fold = useCallback((column: CardColumn, next: boolean) => {
    const now = client.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())?.boardFolds?.[projectId] ?? FIRST_FOLDS
    mutate(next ? [...new Set([...now, column])] : now.filter((one) => one !== column))
  }, [client, mutate, projectId])
  return { folded, fold }
}

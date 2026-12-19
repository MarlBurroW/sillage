import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { featureExists, featureOn, withFeatureSwitches, type FeatureId, type FeatureSwitches, type ResolveFeatureProposalBody, type UserSettingsDto } from '@sillage/protocol'
import { api } from './api'
import { useInstance } from './instance'
import type { PanelTab } from './panel'
import { useUserSettings } from './user-settings'
import { queryKeys } from './query-keys'

/** Whether a feature shows for a given id; see `useFeatures`. */
export type FeatureCheck = (id: FeatureId) => boolean

/**
 * What this account shows (the protocol's `features.ts`): a feature it switched off, or one this
 * edition does not have, leaves every place it appears. On while the settings load: an account
 * that never switched anything off, the usual case, sees nothing appear late. On too when the
 * settings carry no onboarding answers, as from a server older than the switches (a web bundle
 * deployed ahead of its server): reading them would blank every screen that asks.
 */
export function useFeatures(): FeatureCheck {
  const { data: settings } = useUserSettings()
  const { data: instance } = useInstance()
  const capabilities = instance?.capabilities
  return useCallback((id) => featureExists(id, capabilities) && (!settings?.onboarding || featureOn(settings, id)), [settings, capabilities])
}

export function useFeature(id: FeatureId): boolean {
  return useFeatures()(id)
}

/** The panel tabs a feature takes away with it; the others are always there. */
export const PANEL_TAB_FEATURES: Partial<Record<PanelTab, FeatureId>> = {
  git: 'git',
  // Agents' changes turn by turn: the same reading as Git, of the session alone.
  history: 'git',
  terminals: 'terminals',
  // Project actions run in terminals.
  actions: 'terminals',
  preview: 'previews',
  card: 'board',
  agents: 'backgroundAgents',
  browser: 'agentBrowser',
  mcp: 'mcp',
}

/** Switches features, shown at once and put back if the server refuses. */
export function useUpdateFeatures() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (features: FeatureSwitches) => api.patch<UserSettingsDto>('/api/me/settings', { features }),
    onMutate: async (features) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), withFeatureSwitches(previous, features))
      return { previous }
    },
    onError: (_error, _features, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings, features) => {
      queryClient.setQueryData(queryKeys.userSettings.root(), settings)
      // Switched on, the news ticker reads the feeds the server fetches now.
      if (features.news) void queryClient.invalidateQueries({ queryKey: queryKeys.news.root() })
    },
  })
}

/**
 * Answers an agent's offer to turn a feature on (`propose_feature`). Either answer sets the
 * switch: a declined feature is not offered again. The interface follows from the settings the
 * server returns; the card itself folds when the answer reaches the thread.
 */
export function useResolveFeatureProposal(conversationId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ requestId, outcome }: ResolveFeatureProposalBody & { requestId: string }) =>
      api.post<UserSettingsDto>(`/api/conversations/${encodeURIComponent(conversationId)}/feature-proposals/${encodeURIComponent(requestId)}`, { outcome }),
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

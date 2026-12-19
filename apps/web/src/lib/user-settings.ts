import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect } from 'react'
import { DEFAULT_PROJECT_DEFAULTS, DEFAULT_VOICE_PREFS, type AgentConfig, type AgentKind, type BoardOrder, type ComposerLayout, type NotificationPrefs, type OnboardingState, type ProjectDefaults, type SearchEngine, type SpokenLanguage, type UsageLimitResumePrefs, type UserSettingsDto, type VoicePrefs, type WhatsNewState } from '@sillage/protocol'
import { api } from './api'
import { setDateFormat } from './dates'
import { useLocale } from './i18n'
import { queryKeys } from './query-keys'

/** Use `enabled` for screens mounted before login: the route returns 401 without an account. */
export function useUserSettings(enabled = true) {
  return useQuery({
    queryKey: queryKeys.userSettings.root(),
    queryFn: () => api.get<UserSettingsDto>('/api/me/settings'),
    enabled,
  })
}

/**
 * Records in the account the language this browser shows, which agents' tools follow: the user
 * guide's `search_guide` and `read_guide` then name the labels on the person's screen. Only when
 * it differs, so a browser switching back and forth costs one request per change.
 */
export function useRecordInterfaceLanguage(settings: UserSettingsDto | undefined): void {
  const language = useLocale()
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!settings || settings.interfaceLanguage === language) return
    api.patch<UserSettingsDto>('/api/me/settings', { interfaceLanguage: language })
      .then((next) => queryClient.setQueryData(queryKeys.userSettings.root(), next))
      .catch(() => { /* A later change or the next load tries again; nothing on screen depends on it. */ })
  }, [settings, language, queryClient])
}

/** Writes every date the way this account reads them. Before the first paint: they must not change under its eyes. */
export function useDateFormat(settings: UserSettingsDto | undefined): void {
  const { timeZone = null, clock = null } = settings ?? {}
  useLayoutEffect(() => setDateFormat(timeZone, clock), [timeZone, clock])
}

const PATCH_KEY = ['user-settings-patch']

/** Replaces whole fields: shown at once, put back if the server refuses. */
export function usePatchUserSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: PATCH_KEY,
    mutationFn: (patch: Partial<Pick<UserSettingsDto, 'voice' | 'timeZone' | 'clock'>>) => api.patch<UserSettingsDto>('/api/me/settings', patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, ...patch })
      return { previous }
    },
    onError: (_error, _patch, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => {
      // A slider moved again meanwhile: an older answer must not pull it back.
      if (queryClient.isMutating({ mutationKey: PATCH_KEY }) === 1) queryClient.setQueryData(queryKeys.userSettings.root(), settings)
    },
  })
}

/** Where the account's address bars search; applied at once, reverted if the server refuses. */
export function useUpdateSearchEngine() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (searchEngine: SearchEngine) => api.patch<UserSettingsDto>('/api/me/settings', { searchEngine }),
    onMutate: async (searchEngine) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, searchEngine })
      return { previous }
    },
    onError: (_error, _engine, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

/** The account's voice preferences and their updater. */
export function useVoicePrefs(): [VoicePrefs, (patch: Partial<VoicePrefs>) => void] {
  const queryClient = useQueryClient()
  const { data } = useUserSettings()
  const { mutate } = usePatchUserSettings()
  const prefs = data?.voice ?? DEFAULT_VOICE_PREFS
  return [prefs, (patch) => {
    // From the cache rather than the render: two changes may come before the next one.
    const current = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())?.voice ?? prefs
    mutate({ voice: { ...current, ...patch } })
  }]
}

/** The language the account speaks to Sillage: the one it chose, else the one it reads. */
export function useSpokenLanguage(): SpokenLanguage {
  const { data } = useUserSettings()
  const language = useLocale()
  return data?.voice.language ?? language
}

/** Defaults for future projects, using protocol defaults until the account loads. */
export function useProjectDefaults(): ProjectDefaults {
  const { data } = useUserSettings()
  return data?.projectDefaults ?? DEFAULT_PROJECT_DEFAULTS
}

/** Replace both defaults atomically and apply immediately because they are clickable cards. */
export function useUpdateProjectDefaults() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (projectDefaults: ProjectDefaults) => api.patch<UserSettingsDto>('/api/me/settings', { projectDefaults }),
    onMutate: async (projectDefaults) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, projectDefaults })
      return { previous }
    },
    onError: (_error, _defaults, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

/**
 * Board column order and its updater. Apply immediately so the board reorders on click, reverting
 * on server rejection.
 */
export function useBoardOrder(projectId: string | undefined): [BoardOrder, (order: BoardOrder) => void] {
  const queryClient = useQueryClient()
  const { data } = useUserSettings()
  const update = useMutation({
    mutationFn: (order: BoardOrder) => api.patch<UserSettingsDto>('/api/me/settings', { boardOrder: { projectId, order } }),
    onMutate: async (order) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous && projectId) {
        queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, boardOrder: { ...previous.boardOrder, [projectId]: order } })
      }
      return { previous }
    },
    onError: (_error, _order, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
  const order = (projectId && data?.boardOrder[projectId]) || 'manual'
  return [order, (next) => update.mutate(next)]
}

/**
 * Replace hidden CLIs atomically and apply immediately: rows disappear on click and return
 * unchanged if rejected.
 */
export function useUpdateHiddenAgents() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (hiddenAgents: AgentKind[]) => api.patch<UserSettingsDto>('/api/me/settings', { hiddenAgents }),
    onMutate: async (hiddenAgents) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, hiddenAgents })
      return { previous }
    },
    onError: (_error, _agents, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

const ONBOARDING_SAVE = ['onboarding-save'] as const

/**
 * Replace onboarding state atomically and apply immediately: show the next step on click instead of
 * waiting for the persistence round trip.
 */
export function useUpdateOnboarding() {
  const queryClient = useQueryClient()
  // Each click sends the whole state, built on the one shown. Saves therefore reach the server in
  // click order, and a save's answer or failure is not applied over a later click: a CLI picked
  // right after changing step went back to the default when the step's answer came in.
  const superseded = () => queryClient.isMutating({ mutationKey: ONBOARDING_SAVE }) > 1
  return useMutation({
    mutationKey: ONBOARDING_SAVE,
    scope: { id: ONBOARDING_SAVE[0] },
    mutationFn: (onboarding: OnboardingState) => api.patch<UserSettingsDto>('/api/me/settings', { onboarding }),
    onMutate: async (onboarding) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, onboarding })
      return { previous }
    },
    onError: (_error, _state, context) => {
      if (context?.previous && !superseded()) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => {
      if (!superseded()) queryClient.setQueryData(queryKeys.userSettings.root(), settings)
    },
  })
}

/**
 * Replace the post-update window's state, applied at once: the window must not come back while the
 * request is on its way.
 */
export function useUpdateWhatsNew() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (whatsNew: WhatsNewState) => api.patch<UserSettingsDto>('/api/me/settings', { whatsNew }),
    onMutate: async (whatsNew) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, whatsNew })
      return { previous }
    },
    onError: (_error, _state, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

/** Replace a CLI's defaults atomically: the route does not merge individual fields. */
export function useUpdateAgentDefault() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (agentDefault: AgentConfig) =>
      api.patch<UserSettingsDto>('/api/me/settings', { agentDefault }),
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

/**
 * Collapsed sidebar projects. Apply locally before the reply: waiting a round trip to rotate a
 * frequently used chevron makes the sidebar feel sluggish. The server reply is authoritative as
 * with every mutation.
 */
export function useUpdateCollapsedProjects() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (collapsedProjects: string[]) =>
      api.patch<UserSettingsDto>('/api/me/settings', { collapsedProjects }),

    onMutate: async (collapsedProjects) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) {
        queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, collapsedProjects })
      }
      return { previous }
    },

    onError: (_error, _ids, context) => {
      // Server rejected the collapse: restore known state or the project would be closed now and reopen on reload.
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },

    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

/** Replace requested notification types atomically and apply immediately. */
/** Replace the resume-after-limit preferences atomically: one form, three fields. */
export function useUpdateUsageLimitResume() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (usageLimitResume: UsageLimitResumePrefs) => api.patch<UserSettingsDto>('/api/me/settings', { usageLimitResume }),
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

export function useUpdateNotificationPrefs() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (notifications: NotificationPrefs) => api.patch<UserSettingsDto>('/api/me/settings', { notifications }),
    onMutate: async (notifications) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, notifications })
      return { previous }
    },
    onError: (_error, _prefs, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

/** The toasts' switches, apart from the devices' ones, applied before the round trip like them. */
export function useUpdateToastPrefs() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (toasts: NotificationPrefs) => api.patch<UserSettingsDto>('/api/me/settings', { toasts }),
    onMutate: async (toasts) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, toasts })
      return { previous }
    },
    onError: (_error, _prefs, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

/**
 * Replace composer-pinned settings atomically and apply immediately: chips appearing a round trip
 * later would make pinning look unsuccessful.
 */
export function useUpdateComposerLayout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (composerLayout: ComposerLayout) => api.patch<UserSettingsDto>('/api/me/settings', { composerLayout }),
    onMutate: async (composerLayout) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.userSettings.root() })
      const previous = queryClient.getQueryData<UserSettingsDto>(queryKeys.userSettings.root())
      if (previous) queryClient.setQueryData(queryKeys.userSettings.root(), { ...previous, composerLayout })
      return { previous }
    },
    onError: (_error, _layout, context) => {
      if (context?.previous) queryClient.setQueryData(queryKeys.userSettings.root(), context.previous)
    },
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.userSettings.root(), settings),
  })
}

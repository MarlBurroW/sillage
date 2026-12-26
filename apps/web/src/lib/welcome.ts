import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { conversationPath, type BuiltinAgent, type ConversationDto, type ResolveWelcomeCardBody, type UserSettingsDto, type WelcomeProfile } from '@sillage/protocol'
import { api } from './api'
import { builtinEntries, useAgentAvailability } from './agents'
import { useAllConversations } from './conversations'
import { useCurrentUser } from './session'
import { useTranslate } from './i18n'
import { useAgentsUsage } from './usage'
import { useUserSettings } from './user-settings'
import { welcomeAgentOrder } from './welcome-order'
import { wsClient } from './ws-client'
import { queryKeys } from './query-keys'

/**
 * The welcome conversation (card 285): a personal discussion where an agent sets Sillage up with
 * the person, through cards Sillage renders in the thread.
 */

/** Its first answer, `null` until given: screens that would otherwise ask technical questions read it. */
export function useWelcomeProfile(): WelcomeProfile | null {
  const { data: settings } = useUserSettings()
  return settings?.onboarding.answers.profile ?? null
}

/**
 * The installed and enabled CLIs, and among them the one the person last worked with. Built-in ones:
 * a welcome conversation promises an agent that only reads (`readerConfig` on the server).
 */
function useWelcomeCandidates(enabled: boolean): { installed: BuiltinAgent[]; last: BuiltinAgent | null } {
  const { data: availability } = useAgentAvailability(enabled)
  const { data: conversations } = useAllConversations(enabled)
  const { data: user } = useCurrentUser()
  return useMemo(() => {
    const installed = builtinEntries(availability?.agents).filter((entry) => entry.enabled && entry.installed).map((entry) => entry.agent)
    let last: { agent: BuiltinAgent; updatedAt: number } | null = null
    for (const { agent: used, updatedAt, userId } of conversations ?? []) {
      const agent = installed.find((candidate) => candidate === used)
      if (userId !== user?.id || !agent) continue
      if (!last || updatedAt > last.updatedAt) last = { agent, updatedAt }
    }
    return { installed, last: last?.agent ?? null }
  }, [availability, conversations, user?.id])
}

/**
 * The CLIs a welcome conversation can start with: the installed ones, the person's last used first,
 * the safest default; they pick another when there are several.
 */
export function useWelcomeAgents(enabled = true): BuiltinAgent[] {
  const { installed, last } = useWelcomeCandidates(enabled)
  return useMemo(() => welcomeAgentOrder(installed, last), [installed, last])
}

/**
 * The CLI a first run's welcome conversation starts with: the one picked on the agents step while
 * it is still installed, else the last used, else one the agents step found signed in (a first run
 * has no history: the fourth audit saw Claude proposed while only Codex was known to be signed in).
 * Null when none is installed. `ready` once the readings came back: before, no CLI would read as
 * none installed, and the button would name one CLI, then another.
 */
export function useFirstRunAgent(picked: BuiltinAgent | null, enabled = true): { agents: BuiltinAgent[]; agent: BuiltinAgent | null; ready: boolean } {
  const { installed, last } = useWelcomeCandidates(enabled)
  // The agents step's sign-in checks, read from the cache: this never probes a CLI itself.
  const usages = useAgentsUsage(installed, false)
  const agents = welcomeAgentOrder(installed, last, installed.filter((_, index) => usages[index]?.data?.plan != null))
  // The same queries as `useWelcomeCandidates`, read from the cache for their state.
  const availability = useAgentAvailability(enabled)
  const conversations = useAllConversations(enabled)
  const checking = usages.some((usage) => usage.data === undefined && usage.fetchStatus === 'fetching')
  return {
    agents,
    agent: picked && agents.includes(picked) ? picked : (agents[0] ?? null),
    ready: availability.isFetched && conversations.isFetched && !checking,
  }
}

/**
 * Opens a welcome conversation and goes there. Its title is written in the interface's language.
 * From the first run, the server ends it as it opens the conversation.
 */
export function useStartWelcome({ firstRun = false }: { firstRun?: boolean } = {}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const t = useTranslate()
  return useMutation({
    mutationFn: (agent: BuiltinAgent) => api.post<ConversationDto>('/api/welcome', { agent, title: t('welcome.title') }),
    onSuccess: (created) => {
      queryClient.setQueryData(queryKeys.conversation.detail(created.id), created)
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      if (firstRun) {
        // The first run's router sends every address back to it: write the conversation's
        // address first, then end the first run, and the application's router opens there (see
        // `App`).
        window.history.replaceState(null, '', conversationPath(created))
        queryClient.setQueryData<UserSettingsDto>(queryKeys.userSettings.root(), (settings) => settings && { ...settings, onboarding: { ...settings.onboarding, pending: false, step: 0 } })
      } else {
        navigate(conversationPath(created))
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.userSettings.root() })
    },
  })
}

/**
 * Answers a card once the interface has saved what it sets: `message` is what the person says to
 * the agent; without it the agent is not woken.
 */
export function useResolveWelcomeCard(conversationId: string) {
  return useMutation({
    mutationFn: ({ requestId, ...body }: ResolveWelcomeCardBody & { requestId: string }) =>
      api.post<void>(`/api/conversations/${encodeURIComponent(conversationId)}/welcome/${encodeURIComponent(requestId)}`, body),
  })
}

/**
 * Settings the welcome agent applied in the person's place: reread, so the appearance and the
 * screens follow at once (`useAppearanceSync` adopts the new look).
 */
export function useSettingsLive(): void {
  const queryClient = useQueryClient()
  useEffect(() => wsClient.onSettingsChanged(() => void queryClient.invalidateQueries({ queryKey: queryKeys.userSettings.root() })), [queryClient])
}

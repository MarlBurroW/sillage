import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { conversationPath, type AgentKind, type ConversationDto, type ResolveWelcomeCardBody, type UserSettingsDto, type WelcomeProfile } from '@sillage/protocol'
import { api } from './api'
import { useAgentAvailability } from './agents'
import { useAllConversations } from './conversations'
import { useCurrentUser } from './session'
import { useTranslate } from './i18n'
import { USER_SETTINGS_KEY, useUserSettings } from './user-settings'
import { wsClient } from './ws-client'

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
 * The CLIs a welcome conversation can start with: the installed ones, the person's last used first.
 * Whether a CLI is signed in cannot be told from here (usage readings miss API keys), so the one
 * they last worked with is the safest default, and they pick another when there are several.
 */
export function useWelcomeAgents(enabled = true): AgentKind[] {
  const { data: availability } = useAgentAvailability(enabled)
  const { data: conversations } = useAllConversations(enabled)
  const { data: user } = useCurrentUser()
  return useMemo(() => {
    const ready = (availability?.agents ?? []).filter((entry) => entry.enabled && entry.installed).map((entry) => entry.agent)
    let last: ConversationDto | null = null
    for (const conversation of conversations ?? []) {
      if (conversation.userId !== user?.id || !ready.includes(conversation.agent)) continue
      if (!last || conversation.updatedAt > last.updatedAt) last = conversation
    }
    return last ? [last.agent, ...ready.filter((agent) => agent !== last.agent)] : ready
  }, [availability, conversations, user?.id])
}

/**
 * The CLI a first run's welcome conversation starts with: the one picked on the agents step while
 * it is still installed, else the first `useWelcomeAgents` proposes; null when none is installed.
 * `ready` once both readings came back: before, no CLI would read as none installed.
 */
export function useFirstRunAgent(picked: AgentKind | null, enabled = true): { agents: AgentKind[]; agent: AgentKind | null; ready: boolean } {
  const agents = useWelcomeAgents(enabled)
  // The same queries as `useWelcomeAgents`, read from the cache for their state.
  const availability = useAgentAvailability(enabled)
  const conversations = useAllConversations(enabled)
  return {
    agents,
    agent: picked && agents.includes(picked) ? picked : (agents[0] ?? null),
    ready: availability.isFetched && conversations.isFetched,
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
    mutationFn: (agent: AgentKind) => api.post<ConversationDto>('/api/welcome', { agent, title: t('welcome.title') }),
    onSuccess: (created) => {
      queryClient.setQueryData(['conversation', created.id], created)
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
      if (firstRun) {
        // The first run's router sends every address back to it: write the conversation's
        // address first, then end the first run, and the application's router opens there (see
        // `App`).
        window.history.replaceState(null, '', conversationPath(created))
        queryClient.setQueryData<UserSettingsDto>(USER_SETTINGS_KEY, (settings) => settings && { ...settings, onboarding: { ...settings.onboarding, pending: false, step: 0 } })
      } else {
        navigate(conversationPath(created))
      }
      void queryClient.invalidateQueries({ queryKey: USER_SETTINGS_KEY })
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
  useEffect(() => wsClient.onSettingsChanged(() => void queryClient.invalidateQueries({ queryKey: USER_SETTINGS_KEY })), [queryClient])
}

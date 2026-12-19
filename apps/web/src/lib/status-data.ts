import { useEffect, useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AgentConfig, AgentKind, ConversationDto, UsageWindow, WorktreeStatusDto } from '@sillage/protocol'
import type { ChatState, ContextState } from './chat-fold'
import type { BackgroundWork } from './background'
import { useConversationStats } from './conversation-stats'
import { usePreviews } from './previews'
import { sessionVersionGap } from './session-version'
import type { StatusItem, StatusItemKey } from './status-bar'
import type { SubAgent } from './subagents'
import { useAgentUsage, usageAccountOf } from './usage'
import { useConversationWorktree } from './worktrees'
import { queryKeys } from './query-keys'

/**
 * Everything the status line can show for one session, gathered from the folded journal and the
 * few queries behind it. Values a session does not have are null or empty: the line hides them.
 * The settings preview builds the same shape from sample values.
 */
export interface StatusData {
  agent: AgentKind
  /** A CLI process holds the session; null while unknown. */
  warm: boolean | null
  /** Quota windows of the session's account, as the CLI reports them. */
  windows: UsageWindow[]
  context: ContextState | null
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number }
  lastTurnTokens: number | null
  /** API-equivalent cost at public prices, null when unpriced. */
  costUsd: number | null
  subAgents: string[]
  background: string[]
  turnStartedAt: number | null
  model: string | null
  cliVersion: string | null
  versionGap: string | null
  worktree: WorktreeStatusDto | null
  files: number
  tools: { calls: number; errors: number } | null
  previews: { port: number; title: string | null }[]
}

/**
 * Claude's stream reports the window it is drawing on with each turn, fresher than the usage read
 * the server caches for five minutes: it overrides that window, or stands alone until the read
 * arrives.
 */
export function mergeLiveWindow(windows: UsageWindow[], live: ChatState['rateLimit']): UsageWindow[] {
  if (!live || live.utilization === null || live.type === 'overage') return windows
  const fresh = { utilization: live.utilization, resetsAt: live.resetsAt }
  // Codex labels its live window apart from the read one: the id says they are the same.
  const id = live.window ?? live.type
  if (windows.some((window) => window.id === id)) {
    return windows.map((window) => (window.id === id ? { ...window, ...fresh } : window))
  }
  return [...windows, { id, label: live.type, ...fresh }]
}

/** What the status line reads of the folded journal: totals and the session, never the rows. */
export type StatusThread = Pick<ChatState,
  | 'context' | 'inputTokens' | 'outputTokens' | 'cacheCreationTokens' | 'cacheReadTokens' | 'lastTurnTokens'
  | 'rateLimit' | 'turnRunning' | 'turnStartedAt' | 'model' | 'cliVersion' | 'editTurns'>

/** The conversation's stream as the status line reads it: its `StatusThread`, and whether a process holds it. */
export interface StatusStream {
  state: StatusThread
  warm: boolean | null
}

/**
 * The stream (`useChatStream`) cut down to what the status line reads. A streamed reply only grows
 * the rows, so the object stays the same from one beat to the next and the line under the memoized
 * composer is not drawn again. Typed by `StatusThread`: a field the line starts reading has to be
 * added there, then here.
 */
export function useStatusStream({ state, warm }: { state: ChatState; warm: boolean | null }): StatusStream {
  const {
    context, inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, lastTurnTokens,
    rateLimit, turnRunning, turnStartedAt, model, cliVersion, editTurns,
  } = state
  return useMemo(() => ({
    warm,
    state: {
      context, inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, lastTurnTokens,
      rateLimit, turnRunning, turnStartedAt, model, cliVersion, editTurns,
    },
  }), [
    warm, context, inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, lastTurnTokens,
    rateLimit, turnRunning, turnStartedAt, model, cliVersion, editTurns,
  ])
}

export function useStatusData({ conversation, stream, config, runningSubAgents, background, items, agentInstalled }: {
  conversation: ConversationDto
  stream: StatusStream
  config: AgentConfig | null
  runningSubAgents: SubAgent[]
  background: BackgroundWork[]
  items: StatusItem[]
  /** The CLI is known to be installed and enabled (`useAgentInstalled`): only then is its quota read. */
  agentInstalled: boolean
}): StatusData {
  const state = stream.state
  const shown = useMemo(() => new Set<StatusItemKey>(items.filter((item) => item.on).map((item) => item.key)), [items])
  // Each query runs only for an item on the line: a reading nobody shows costs nothing. A CLI not
  // known to be installed (disabled, missing) is never probed: it could only answer with a refusal.
  const usage = useAgentUsage(conversation.agent, shown.has('quota') && agentInstalled, usageAccountOf(config))
  const stats = useConversationStats(conversation.id, shown.has('tools') || shown.has('cost'))
  const previews = usePreviews(shown.has('previews'))
  const worktree = useConversationWorktree(conversation)

  // Figures computed by the server move with each turn: refresh them when one ends, rather than
  // polling while nothing changes.
  const queryClient = useQueryClient()
  const wasRunning = useRef(state.turnRunning)
  useEffect(() => {
    if (wasRunning.current && !state.turnRunning) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversationStats.ofConversation(conversation.id) })
    }
    wasRunning.current = state.turnRunning
  }, [state.turnRunning, queryClient, conversation.id])

  const files = useMemo(() => new Set(state.editTurns.flatMap((turn) => turn.files.map((file) => file.path))).size, [state.editTurns])

  return {
    agent: conversation.agent,
    warm: stream.warm,
    windows: mergeLiveWindow(usage.data?.limitsAvailable ? usage.data.windows : [], state.rateLimit),
    context: state.context,
    tokens: { input: state.inputTokens, output: state.outputTokens, cacheWrite: state.cacheCreationTokens, cacheRead: state.cacheReadTokens },
    lastTurnTokens: state.lastTurnTokens ?? null,
    costUsd: stats.data?.costUsd ?? null,
    subAgents: runningSubAgents.map((agent) => agent.description || agent.type),
    background: background.map((work) => work.description),
    turnStartedAt: state.turnRunning ? (state.turnStartedAt ?? null) : null,
    model: state.model,
    cliVersion: state.cliVersion ?? null,
    versionGap: sessionVersionGap(conversation.agent, state.cliVersion),
    worktree,
    files,
    tools: stats.data ? { calls: stats.data.toolCalls, errors: stats.data.toolErrors } : null,
    previews: (previews.data?.targets ?? [])
      .filter((target) => target.conversationId === conversation.id && !target.hidden)
      .map((target) => ({ port: target.port, title: target.title })),
  }
}

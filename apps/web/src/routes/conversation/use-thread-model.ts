import { useMemo } from 'react'
import type { AgentConfig, ConversationDto } from '@sillage/protocol'
import { appliedPermissionLabel } from '../../components/chat/agent-settings'
import { withoutAskedSteps } from '../../lib/asked-step'
import { buildBackground, type BackgroundWork } from '../../lib/background'
import { useClaudeAccounts } from '../../lib/claude-accounts'
import { useTranslate } from '../../lib/i18n'
import { buildLoops, type ArmedLoop } from '../../lib/loops'
import { useNow } from '../../lib/now'
import { buildSignals } from '../../lib/signals'
import { useStructuralSharing } from '../../lib/structural-sharing'
import { buildSubAgents, type SubAgent } from '../../lib/subagents'
import { buildRows } from '../../lib/tool-rows'
import { useRunningToolLabel } from '../../lib/tool-style'
import { useThinkingShown } from '../../lib/thinking-display'
import { buildTurns } from '../../lib/turns'
import { usageAccountOf } from '../../lib/usage'
import type { ChatStream } from '../../lib/use-chat-stream'
import { usePhoneLayout } from '../../lib/viewport'
import { workflowTasksByToolCall } from '../../lib/workflows'
import type { useAgentModels } from '../../lib/agents'

/** Singleton: recreating an empty list on every render would rerender the panel. */
const NO_BACKGROUND: BackgroundWork[] = []
const NO_LOOPS: ArmedLoop[] = []

/** Infrequent enough for minute-level age display, frequent enough to stay truthful. */
const TICK_MS = 30_000

/**
 * Everything the screen derives from the folded journal: rows, turns, agents and running work. A
 * plain thread (`usePlainThread`) keeps only what the agent says: no reasoning, no tool calls.
 */
export function useThreadModel(stream: Pick<ChatStream, 'state' | 'warm'>, plain = false) {
  const turns = useMemo(() => buildTurns(stream.state.items), [stream.state.items])
  const thinkingShown = useThinkingShown() && !plain
  const phone = usePhoneLayout()
  const rows = useMemo(() => {
    // The plain thread is the welcome conversation's, whose feature proposals end their turn.
    // A phone draws the step that asked above its request.
    const items = phone ? stream.state.items : withoutAskedSteps(stream.state.items)
    const all = buildRows(items, null, stream.state.turnRunning, thinkingShown, plain)
    return plain ? all.filter((row) => row.kind !== 'tool' && row.kind !== 'tool-group') : all
  }, [phone, stream.state.items, stream.state.turnRunning, thinkingShown, plain])
  const runningTool = useRunningToolLabel()
  // Rebuilt with each row a reply streams in, shared while equal: the side panel and the status
  // line under the composer stay as they are until a sub-agent itself moves.
  const subAgents = useStructuralSharing(useMemo(
    () => buildSubAgents(stream.state.items, stream.state.tasks, runningTool),
    [stream.state.items, stream.state.tasks, runningTool],
  ))
  /**
   * Same caveat as background work below: a cold session runs nothing, so a workflow the journal
   * never saw end must not keep claiming running agents.
   */
  const workflowTasks = useMemo(
    () => workflowTasksByToolCall(stream.state.tasks, stream.warm === false),
    [stream.state.tasks, stream.warm],
  )
  const runningSubAgents = useMemo(
    () => subAgents.filter((agent) => agent.status === 'running'),
    [subAgents],
  )
  /**
   * The journal may retain background work no process runs anymore: an abruptly killed daemon
   * cannot write the session-end event. Cold sessions have no process and thus no background
   * work, regardless of the thread.
   */
  const background = useStructuralSharing(useMemo(
    () => (stream.warm === false ? NO_BACKGROUND : buildBackground(stream.state)),
    [stream.warm, stream.state],
  ))
  /** Same reason as background work: scheduled tasks run only while the CLI is alive. */
  const loops = useMemo(
    () => (stream.warm === false ? NO_LOOPS : buildLoops(stream.state)),
    [stream.warm, stream.state],
  )
  /**
   * Periodic wakeup keeps last-loop-wakeup age current. Without armed loops no signal depends
   * on time, so the timer stays stopped.
   */
  const now = useNow(TICK_MS, loops.length > 0)

  return { turns, rows, subAgents, workflowTasks, runningSubAgents, background, loops, now }
}

/** Account shown in usage details, and the signal rows of the header and composer. */
export function useConversationSignals({
  conversation,
  config,
  catalog,
  stream,
  runningSubAgents,
  background,
  loops,
  now,
}: {
  conversation: ConversationDto | undefined
  config: AgentConfig | null
  catalog: ReturnType<typeof useAgentModels>['data']
  stream: ChatStream
  runningSubAgents: SubAgent[]
  background: BackgroundWork[]
  loops: ArmedLoop[]
  now: number
}) {
  const t = useTranslate()
  // The catalog describes CLI login; conversations using an additional account's API
  // key are usage-billed, where a monetary amount does make sense.
  const { data: claudeAccounts } = useClaudeAccounts(conversation?.agent === 'claude')
  const accountKind = claudeAccounts?.accounts.find((entry) => entry.id === usageAccountOf(config))?.kind ?? null
  const billingAccount =
    accountKind === 'apiKey'
      ? { subscriptionType: null, organization: null, billedBySubscription: false }
      : catalog?.account
  /**
   * Permission mode still applied by the CLI when it differs from the chosen one. Otherwise
   * null, with no signal to display.
   */
  const pendingPermission = useMemo(
    () => (config ? appliedPermissionLabel(config, stream.appliedConfig, t) : null),
    [config, stream.appliedConfig, t],
  )
  // Shared while equal: a reply being written changes the lists they come from, not what they say.
  const signals = useStructuralSharing(useMemo(
    () =>
      buildSignals({
        status: stream.status,
        connected: stream.connected,
        subAgents: runningSubAgents,
        background,
        loops,
        queued: stream.state.queued,
        pending: pendingPermission,
        now,
      }),
    [
      stream.status,
      stream.connected,
      runningSubAgents,
      background,
      loops,
      stream.state.queued,
      pendingPermission,
      now,
    ],
  ))

  return { billingAccount, signals }
}

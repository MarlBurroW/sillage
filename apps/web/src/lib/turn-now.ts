import { createContext, useMemo } from 'react'
import { describeActivity, type ChatState, type ToolItem } from './chat-fold'
import { translate, useTranslate } from './i18n'
import type { Signal, SignalKind } from './signals'
import { toolLabel } from './tool-presentation'
import { useStructuralSharing } from './structural-sharing'

/** What the agent does at this moment, and since when, where that has a start: a call that runs. */
export interface TurnStep {
  label: string
  since: number | null
}

/**
 * What the line of state says of a conversation. It changes with each step of a turn, unlike the
 * composer it stands under: it comes by context, so that a memoized composer is not drawn again.
 */
export interface TurnNow {
  signals: Signal[]
  /** Null outside a turn. */
  step: TurnStep | null
  /** Between two Escapes: what the second would do. */
  again: string | null
  /** Shows the request that waits, and puts the focus on its first answer. False when none does. */
  goToRequest: () => boolean
}

export const TurnNowContext = createContext<TurnNow | null>(null)

/** The first that applies is the one said: what is broken, what waits for someone, what works. */
const SAID_FIRST: SignalKind[] = ['error', 'offline', 'interrupted', 'awaiting', 'running']

/**
 * What can hold several at a time, and beside a turn: they stand together over the message field. In
 * one sentence, each hid the others and the step under way.
 */
const TOGETHER = new Set<SignalKind>(['subagents', 'background', 'loop', 'queued', 'pending'])

export function togetherSignals(signals: readonly Signal[]): Signal[] {
  return signals.filter((signal) => TOGETHER.has(signal.kind))
}

/** The one sentence of a session's state, or null when it is at rest. */
export function saidSignal(signals: readonly Signal[]): Signal | null {
  for (const kind of SAID_FIRST) {
    const signal = signals.find((entry) => entry.kind === kind)
    if (signal) return signal
  }
  return null
}

/**
 * The call the main agent waits for: the last one still running since anybody spoke. A call's own
 * message comes in after the call, with no text, and one of several calls made at once can end first.
 */
function runningCall(state: ChatState): ToolItem | null {
  for (let index = state.items.length - 1; index >= 0; index -= 1) {
    const item = state.items[index]!
    if (item.kind === 'tool') {
      if (item.parentToolCallId === null && item.status === 'running') return item
    } else if (item.kind === 'message') {
      if (item.parentToolCallId === null && (item.role === 'user' || item.streamingText || item.blocks.some((block) => block.type !== 'tool_use'))) return null
    }
  }
  return null
}

export interface TurnStepOptions {
  /** The message left, the process is not up yet and the turn has not opened. */
  starting: boolean
  /** The welcome conversation says that the agent works, not with what. */
  plain?: boolean
  /** Says a call otherwise than by its name. */
  word?: (tool: ToolItem) => string
}

/** The step under way. */
export function turnStep(state: ChatState, { starting, plain = false, word }: TurnStepOptions): TurnStep | null {
  if (plain && state.turnRunning) return { label: translate('activity.writing'), since: null }
  const say = word ?? ((tool: ToolItem) => toolLabel(tool.name, tool.presentation))
  const label = describeActivity(state, say)
  if (label === null) return starting ? { label: translate('activity.starting'), since: null } : null
  const call = state.compacting || state.thinkingTokens !== null ? null : runningCall(state)
  return call ? { label: say(call), since: call.ts } : { label, since: null }
}

/** The same step from one streamed row to the next, so that only a new one draws the line again. */
export function useTurnStep(state: ChatState, { starting, plain, word }: TurnStepOptions) {
  const t = useTranslate()
  return useStructuralSharing(useMemo(() => {
    const step = turnStep(state, { starting, plain, word })
    // Neither the thread nor its wall tile has the status line's elapsed time beside a tool name.
    const activity = step?.since != null && !word ? t('activity.toolRunning', { name: step.label }) : step?.label ?? null
    return { step, activity }
  }, [state, starting, plain, word, t]))
}

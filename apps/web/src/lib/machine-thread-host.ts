import type { MachineControl, MachinePage } from '@sillage/protocol'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { emptyChatState, type ChatState } from './chat-fold'
import type { useMachineTimeline } from './machines'
import type { ThreadActions } from './thread-host'

type Live = ReturnType<typeof useMachineTimeline>

export function useMachineHost(live: Live, prefill: (text: string) => void, turn: number) {
  const handlers = useRef({ live, prefill })
  useLayoutEffect(() => { handlers.current = { live, prefill } })
  // Streaming a word must not redraw every earlier message through context.
  return useMemo(() => (position?: number): ThreadActions => {
    const run = (command: MachineControl) => handlers.current.live.control(command)
    return {
      askSideQuestion: (_, question, history, signal) => handlers.current.live.aside(question, history, signal),
      readToolBody: (ref, signal) => handlers.current.live.readToolBody(ref, signal),
      decidePermission: (_, requestId, decision, scope, option) =>
        run({ kind: 'permission', requestId, position: position!, body: { decision, scope, option } }),
      answerQuestion: (_, requestId, status, answers) =>
        run({ kind: 'question', requestId, position: position!, body: { status, answers } }),
      decidePlan: (_, requestId, decision, followUpMode) =>
        run({ kind: 'plan', requestId, position: position!, body: { decision, followUpMode } }),
      answerElicitation: (_, requestId, action, content) =>
        run({ kind: 'elicitation', requestId, position: position!, body: { action, content } }),
      cancelQueuedMessage: (_, queueId) => run({ kind: 'cancelQueued', queueId }),
      resumeQueuedMessage: (_, queueId, recoveryToken) => run({ kind: 'resumeQueued', queueId, recoveryToken }),
      steerQueuedMessage: (_, queueId) => run({ kind: 'steerQueued', queueId, turn }),
      prefillComposer: text => handlers.current.prefill(text),
    }
  }, [turn])
}

export function stateOf(page: MachinePage): ChatState {
  return { ...emptyChatState(), lastSeq: page.cursor, items: page.items, queued: page.queued,
    turnStartedAt: page.turnStartedAt, turnRunning: page.turnRunning, compacting: page.compacting,
    modelFallback: page.modelFallback, context: page.context, thinkingTokens: page.thinkingTokens }
}

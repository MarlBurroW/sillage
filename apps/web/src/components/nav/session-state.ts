import type { ConversationDto } from '@sillage/protocol'
import { useMemo } from 'react'
import { useLiveBackground, useLiveLoops, useLiveMetrics, useLiveSeq, useLiveStatus } from '../../lib/conversation-status'
import { buildSidebarSignals } from '../../lib/signals'

/** What a row of a list knows of its session at this instant. */
export function useSessionState(conversation: ConversationDto) {
  // Socket status takes precedence over the load-time list snapshot.
  const status = useLiveStatus(conversation.id) ?? conversation.status
  const background = useLiveBackground(conversation.id)
  const loops = useLiveLoops(conversation.id)
  const pushedSeq = useLiveSeq(conversation.id)
  // Same precedence as status: pushed values override the load-time list. Cold threads have no
  // pushes yet, so list readings remain correct.
  const metrics = useLiveMetrics(conversation.id) ?? conversation.metrics
  const signals = useMemo(() => buildSidebarSignals({ status, background, loops }), [status, background, loops])
  return { status, signals, metrics, pushedSeq }
}

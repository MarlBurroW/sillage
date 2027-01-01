import type { ConversationDto, WorktreeStatusDto } from '@sillage/protocol'
import { Fragment, useMemo, type ReactNode } from 'react'
import { useLiveMetrics } from '../../lib/conversation-status'
import type { SessionRowField } from '../../lib/session-rows'
import { useWallCards, type WallCardKey } from '../../lib/wall-cards'
import type { RemoteSession } from '../../lib/machine-activity'
import { useMetricPieces, useSessionPieces } from '../nav/session-pieces'

/**
 * What the account chose to read on every card, under the thread as the status line is under the
 * composer. It wraps rather than cuts: whatever was asked for is in sight. Nothing at all when the
 * session has none of it, but for its place when `kept`: the cards of a line are levelled by it.
 */
export function WallTileInfo({ conversation, tree, kept = false }: { conversation: ConversationDto; tree: WorktreeStatusDto | null; kept?: boolean }) {
  const { shown, fields } = useFields()
  const metrics = useLiveMetrics(conversation.id) ?? conversation.metrics
  const pieces = useSessionPieces(conversation, metrics, tree, fields)
  return <InfoLine shown={shown} pieces={pieces} kept={kept} />
}

export function LinkedWallTileInfo({ conversation, kept }: { conversation: RemoteSession; kept: boolean }) {
  const { shown, fields } = useFields()
  const pieces = useMetricPieces(conversation.createdAt, conversation.metrics, fields)
  return <InfoLine shown={shown} pieces={pieces} kept={kept} />
}

function useFields() {
  const { items } = useWallCards()
  const shown = useMemo(() => items.filter((item) => item.on).map((item) => item.key), [items])
  const fields = useMemo(() => new Set(shown), [shown])
  return { shown, fields }
}

function InfoLine({ shown, pieces, kept }: { shown: WallCardKey[]; pieces: Map<SessionRowField, ReactNode>; kept: boolean }) {
  if (pieces.size === 0 && !kept) return null
  return (
    <div className="wall-tile-info" data-wall-tile-info>
      {shown.map((key) => pieces.has(key) ? <Fragment key={key}>{pieces.get(key)}</Fragment> : null)}
    </div>
  )
}

import type { ConversationDto, WorktreeStatusDto } from '@sillage/protocol'
import { Fragment, useMemo } from 'react'
import { useLiveMetrics } from '../../lib/conversation-status'
import { useWallCards } from '../../lib/wall-cards'
import { useSessionPieces } from '../nav/session-pieces'

/**
 * What the account chose to read on every card, under the thread as the status line is under the
 * composer. It wraps rather than cuts: whatever was asked for is in sight. Nothing at all when the
 * session has none of it, but for its place when `kept`: the cards of a line are levelled by it.
 */
export function WallTileInfo({ conversation, tree, kept = false }: { conversation: ConversationDto; tree: WorktreeStatusDto | null; kept?: boolean }) {
  const { items } = useWallCards()
  const shown = useMemo(() => items.filter((item) => item.on).map((item) => item.key), [items])
  const fields = useMemo(() => new Set(shown), [shown])
  const metrics = useLiveMetrics(conversation.id) ?? conversation.metrics
  const pieces = useSessionPieces(conversation, metrics, tree, fields)
  if (pieces.size === 0 && !kept) return null
  return (
    <div className="wall-tile-info" data-wall-tile-info>
      {shown.map((key) => pieces.has(key) ? <Fragment key={key}>{pieces.get(key)}</Fragment> : null)}
    </div>
  )
}

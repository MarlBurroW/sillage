import type { ConversationOrigin } from '@sillage/protocol'
import { Zap } from 'lucide-react'
import { useTranslate } from '../lib/i18n'
import { sessionOriginLabel } from '../lib/session-rows'

/** The origin survives every row preset. An old key's label alone cannot tell the transports apart. */
export function SessionOriginBadge({ origin }: { origin: ConversationOrigin | Pick<ConversationOrigin, 'transport'> }) {
  const t = useTranslate()
  return (
    <span role="img" aria-label={sessionOriginLabel(t, origin)} className="session-origin" data-session-origin={origin.transport ?? 'unknown'} data-clear="">
      {origin.transport === 'mcp' ? t('sessionRows.badge.mcp')
        : origin.transport === 'rest' ? t('sessionRows.badge.api') : <Zap size={14} aria-hidden />}
    </span>
  )
}

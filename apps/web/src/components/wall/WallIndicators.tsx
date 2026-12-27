import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { UsagePanel } from '../chat/UsagePanel'
import { StatusLine } from '../chat/status-bar/StatusBar'
import { useTranslate } from '../../lib/i18n'
import { useWallIndicators } from '../../lib/wall-indicators'
import { usePhoneLayout } from '../../lib/viewport'
import { hasFigure, useIndicatorPieces, type IndicatorPlace } from './indicator-pieces'
import { queryKeys } from '../../lib/query-keys'

/**
 * The band of indicators above the wall: what the account can still spend and what the machine
 * holds, at a glance while the sessions work. There as soon as one is chosen, even without a value
 * yet, so the cards never jump when a source answers late. Chosen from the wall's display menu.
 * A phone keeps only the figures it has, and no band when there are none.
 */
export function WallIndicators() {
  const t = useTranslate()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { items } = useWallIndicators()
  const phone = usePhoneLayout()
  const all = useIndicatorPieces(items)
  const pieces = phone ? all.filter(hasFigure) : all
  const [usage, setUsage] = useState<Extract<IndicatorPlace, { kind: 'usage' }> | null>(null)
  const open = (place: IndicatorPlace) => (place.kind === 'usage' ? setUsage(place) : navigate(place.to))
  if (!items.some((item) => item.on) || (phone && pieces.length === 0)) return null

  return (
    <div className="wall-indicators" data-wall-indicators>
      <StatusLine pieces={pieces} labels={{ line: t('wall.indicators.label'), sheetTitle: t('wall.indicators.label') }} onOpen={open} side="bottom" className="min-w-0 flex-1" />
      {usage ? (
        <UsagePanel agent={usage.agent} account={usage.account} accountLabel={usage.label} open
          onOpenChange={(next) => {
            if (next) return
            setUsage(null)
            // The panel may just have read the account: the band shows it without waiting for its poll.
            void queryClient.invalidateQueries({ queryKey: queryKeys.quotas.root() })
          }} />
      ) : null}
    </div>
  )
}

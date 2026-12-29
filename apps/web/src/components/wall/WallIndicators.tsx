import { useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { queryKeys } from '../../lib/query-keys'
import { useWallIndicators } from '../../lib/wall-indicators'
import { StatusLine } from '../chat/status-bar/StatusBar'
import { UsagePanel } from '../chat/UsagePanel'
import { hasFigure, useIndicatorPieces, type IndicatorPlace } from './indicator-pieces'

/** Where a piece of the band leads: an account's usage over the wall, or the page that tells the whole story. */
export function useIndicatorPlaces(): { open: (place: IndicatorPlace) => void; panel: ReactNode } {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [usage, setUsage] = useState<Extract<IndicatorPlace, { kind: 'usage' }> | null>(null)
  return {
    open: (place) => (place.kind === 'usage' ? setUsage(place) : navigate(place.to)),
    panel: usage ? (
      <UsagePanel agent={usage.agent} account={usage.account} accountLabel={usage.label} open
        onOpenChange={(next) => {
          if (next) return
          setUsage(null)
          // The panel may just have read the account: the band shows it without waiting for its poll.
          void queryClient.invalidateQueries({ queryKey: queryKeys.quotas.root() })
        }} />
    ) : null,
  }
}

/**
 * The band of indicators above the wall: what the account can still spend and what the machine
 * holds, at a glance while the sessions work. Chosen from the wall's display menu. A phone keeps only
 * the figures it has, and no band when there are none; larger screens draw it in `DeskIndicators`.
 */
export function WallIndicators() {
  const t = useTranslate()
  const pieces = useIndicatorPieces(useWallIndicators().items).filter(hasFigure)
  const { open, panel } = useIndicatorPlaces()
  if (pieces.length === 0) return null

  return (
    <div className="wall-indicators" data-wall-indicators>
      <StatusLine pieces={pieces} labels={{ line: t('wall.indicators.label'), sheetTitle: t('wall.indicators.label') }} onOpen={open} side="bottom" className="min-w-0 flex-1" />
      {panel}
    </div>
  )
}

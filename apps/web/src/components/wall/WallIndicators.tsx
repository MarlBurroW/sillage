import { useQueryClient } from '@tanstack/react-query'
import { SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { IconButton } from '../ui'
import { UsagePanel } from '../chat/UsagePanel'
import { StatusLine } from '../chat/status-bar/StatusBar'
import { useTranslate } from '../../lib/i18n'
import { useWallIndicators } from '../../lib/wall-indicators'
import { useIndicatorPieces, type IndicatorPlace } from './indicator-pieces'
import { WallIndicatorSettings } from './WallIndicatorSettings'
import { queryKeys } from '../../lib/query-keys'

/**
 * The band of indicators above the wall: what the account can still spend and what the machine
 * holds, at a glance while the sessions work. Always there, even empty, so the cards never jump
 * when a source answers late.
 */
export function WallIndicators() {
  const t = useTranslate()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { items } = useWallIndicators()
  const pieces = useIndicatorPieces(items)
  const [usage, setUsage] = useState<Extract<IndicatorPlace, { kind: 'usage' }> | null>(null)
  const [configuring, setConfiguring] = useState(false)
  const open = (place: IndicatorPlace) => (place.kind === 'usage' ? setUsage(place) : navigate(place.to))
  const labels = { line: t('wall.indicators.label'), configure: t('wall.indicators.configure'), sheetTitle: t('wall.indicators.label'), customize: t('wall.indicators.configure') }

  return (
    <div className="wall-indicators" data-wall-indicators>
      {items.some((item) => item.on) ? (
        <StatusLine pieces={pieces} labels={labels} onConfigure={() => setConfiguring(true)} onOpen={open} side="bottom" className="min-w-0 flex-1" />
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{t('wall.indicators.empty')}</span>
          <IconButton label={labels.configure} size="sm" onClick={() => setConfiguring(true)}><SlidersHorizontal size={12} /></IconButton>
        </>
      )}
      {usage ? (
        <UsagePanel agent={usage.agent} account={usage.account} accountLabel={usage.label} open
          onOpenChange={(next) => {
            if (next) return
            setUsage(null)
            // The panel may just have read the account: the band shows it without waiting for its poll.
            void queryClient.invalidateQueries({ queryKey: queryKeys.quotas.root() })
          }} />
      ) : null}
      <WallIndicatorSettings open={configuring} onOpenChange={setConfiguring} />
    </div>
  )
}

import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { WALL_INDICATORS, useWallIndicators } from '../../lib/wall-indicators'
import { StatusLine } from '../chat/status-bar/StatusBar'
import { useIndicatorPieces } from './indicator-pieces'
import { WallLineSettings } from './WallLineSettings'

/** The band's settings, previewed on the account's real figures: in the band itself where it stays in sight beside them. */
export function WallIndicatorSettings({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { items, save } = useWallIndicators()
  const pieces = useIndicatorPieces(items)
  const labels = { line: t('wall.indicators.label'), sheetTitle: t('wall.indicators.label') }
  return (
    <WallLineSettings open={open} onOpenChange={onOpenChange} wide title={t(phone ? 'wall.indicators.settings.title' : 'wall.indicators.label')} catalog={WALL_INDICATORS} items={items} save={save}
      name={(key) => t(`wall.indicator.${key}.name`)} description={(key) => t(`wall.indicator.${key}.description`)}
      preview={phone ?
        <div className="flex min-h-9 items-center rounded-md border border-line bg-canvas px-2" data-wall-indicators-preview>
          {pieces.length > 0
            ? <StatusLine pieces={pieces} labels={labels} onOpen={() => undefined} preview side="bottom" className="min-w-0 flex-1" />
            : <span className="text-[0.6875rem] text-ink-faint">{t('wall.indicators.empty')}</span>}
        </div>
        : null} />
  )
}

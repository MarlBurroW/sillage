import type { ParakeetStatusDto } from '@sillage/protocol'
import { formatBytes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'

/** How much of the model is here, then its trial. */
export function ParakeetProgress({ status: { received, total } }: { status: ParakeetStatusDto }) {
  const t = useTranslate()
  const trying = received >= total
  const label = t(trying ? 'voice.parakeet.trying' : 'voice.parakeet.downloading')
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span role="status">{label}</span>
        {trying ? null : <span className="shrink-0 text-xs text-ink-soft tabular-nums">{t('voice.parakeet.received', { received: formatBytes(received), total: formatBytes(total) })}</span>}
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(received / total * 100)} className="h-1.5 w-full overflow-hidden rounded-full bg-surface-high">
        <div className="h-full rounded-full bg-accent transition-[width] duration-700 ease-linear" style={{ width: `${received / total * 100}%` }} />
      </div>
    </div>
  )
}

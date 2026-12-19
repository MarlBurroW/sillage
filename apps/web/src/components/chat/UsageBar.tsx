import type { UsageWindow } from '@sillage/protocol'
import { translate, useTranslate } from '../../lib/i18n'
import { cx } from '../ui'

/**
 * CLI-reported quota window shared by detailed panels and draft pages showing the same measure at
 * different moments.
 */

/** Display warning thresholds: neither protocol provides usable severity levels. */
const CAUTION_AT = 0.75
const CRITICAL_AT = 0.9

export function toneFor(utilization: number | null): string {
  if (utilization === null) return 'bg-line-strong'
  if (utilization >= CRITICAL_AT) return 'bg-critical'
  if (utilization >= CAUTION_AT) return 'bg-caution'
  return 'bg-accent'
}

/** Text colour for the same thresholds: `calm` below caution (the accent for a ring, nothing for prose). */
export function toneText(utilization: number | null, calm = 'text-accent'): string {
  if (utilization === null) return 'text-line-strong'
  if (utilization >= CRITICAL_AT) return 'text-critical'
  if (utilization >= CAUTION_AT) return 'text-caution'
  return calm
}

/** Readable remaining duration in days, hours, then minutes. */
export function untilReset(resetsAt: number | null, now = Date.now()): string | null {
  if (resetsAt === null) return null
  const minutes = Math.round((resetsAt - now) / 60_000)
  if (minutes <= 0) return translate('usage.reset.imminent')
  if (minutes < 60) return translate('usage.reset.inMinutes', { minutes })

  const hours = Math.round(minutes / 60)
  if (hours < 48) return translate('usage.reset.inHours', { hours })
  return translate('usage.reset.inDays', { days: Math.round(hours / 24) })
}

/** Reading age: absolute times do not convey freshness. */
export function readAge(fetchedAt: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - fetchedAt) / 1000))
  if (seconds < 60) return translate('usage.age.seconds', { seconds })
  const minutes = Math.round(seconds / 60)
  return minutes < 60
    ? translate('usage.age.minutes', { minutes })
    : translate('usage.age.hours', { hours: Math.round(minutes / 60) })
}

export function UsageBar({ window }: { window: UsageWindow }) {
  const t = useTranslate()
  const percent = window.utilization === null ? null : Math.round(window.utilization * 100)
  const reset = untilReset(window.resetsAt)

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="min-w-0 flex-1 truncate text-ink">{window.label}</span>
        <span className="shrink-0 font-medium text-ink">
          {percent === null ? '?' : `${percent} %`}
        </span>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-surface-high">
        <div
          className={cx('h-full rounded-full transition-[width]', toneFor(window.utilization))}
          // Unknown utilization draws nothing: empty bars would falsely claim zero.
          style={{ width: `${Math.min(percent ?? 0, 100)}%` }}
        />
      </div>

      {reset ? (
        <p className="text-[0.6875rem] text-ink-faint">{t('usage.reset.label', { reset })}</p>
      ) : null}
    </div>
  )
}

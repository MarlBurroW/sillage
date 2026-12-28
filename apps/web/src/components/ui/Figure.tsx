import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react'
import { cx } from './cx'
import { InfoHint } from './InfoHint'

type MeterTone = 'caution' | 'critical' | 'positive'

/** How much of something is used: `value` from 0 to 1. 4 px in a line, 8 under a figure (`tall`). */
export function Meter({ value, label, tone, tall = false, className, style, ...props }: ComponentPropsWithRef<'span'> & {
  value: number
  /** What it measures, when the words beside it do not say it. */
  label?: string
  tone?: MeterTone
  tall?: boolean
}) {
  const share = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
  return (
    <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} {...props}
      data-tone={tone} data-tall={tall ? '' : undefined} className={cx('desk-meter', className)} style={{ ...style, '--desk-meter': share } as CSSProperties}>
      <span />
    </span>
  )
}

/** One figure of a page that surveys: its name, itself, a line about it, then a curve or a `Meter`. */
export function Figure({ label, hint, value, unit, detail, tone, children, className, ...props }: Omit<ComponentPropsWithRef<'div'>, 'title'> & {
  label: string
  hint?: ReactNode
  value: ReactNode
  /** After it, quieter: its unit, or what it is out of. */
  unit?: ReactNode
  /** One line under it. Its place is kept while it is empty. */
  detail?: ReactNode
  /** The colour of the figure when it needs a look. */
  tone?: 'caution' | 'critical'
}) {
  return (
    <div role="group" aria-label={label} {...props} className={cx('desk-figure', className)}>
      <span className="desk-figure-label"><span className="truncate">{label}</span>{hint ? <InfoHint label={label}>{hint}</InfoHint> : null}</span>
      <span className={cx('desk-figure-value', tone === 'caution' && 'text-caution', tone === 'critical' && 'text-critical')}>{value}{unit ? <small>{unit}</small> : null}</span>
      <span className="desk-figure-detail truncate">{detail}</span>
      {children}
    </div>
  )
}

import { AlertTriangle, CircleAlert, CircleCheck, Info } from 'lucide-react'
import type { ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from './cx'
import { StateTile } from './StateTile'
import { Tag } from './Tag'

type BannerTone = 'critical' | 'caution' | 'info' | 'positive'

const TONES: Record<BannerTone, { className: string; icon: ReactNode }> = {
  critical: {
    className: 'sg-notice sg-notice-critical',
    icon: <CircleAlert size={16} />,
  },
  caution: {
    className: 'sg-notice sg-notice-caution',
    icon: <AlertTriangle size={16} />,
  },
  info: {
    className: 'border-line bg-surface-high text-ink-soft',
    icon: <Info size={16} />,
  },
  positive: {
    className: 'border-positive/35 bg-positive/10 text-positive',
    icon: <CircleCheck size={16} />,
  },
}

export function Banner({ tone = 'critical', children }: { tone?: BannerTone; children: ReactNode }) {
  const { className, icon } = TONES[tone]
  return (
    <div
      role={tone === 'critical' ? 'alert' : 'status'}
      className={cx('flex items-start gap-2 px-3 py-2 text-sm', (tone === 'info' || tone === 'positive') && 'rounded-md border', className)}
    >
      <span className="sg-notice-icon mt-0.5 shrink-0">{icon}</span>
      <span data-selectable className="min-w-0">{children}</span>
    </div>
  )
}

interface EmptyStateProps {
  /** Drawn at 32 px on a phone, whatever size it is given. */
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
  /** All its phone screen holds: it stands a little above the middle instead of at the top. */
  alone?: boolean
}

/** A place with nothing in it: `StateTile` on larger screens, where a page that asks for its content uses `PageState`. */
export function EmptyState({ icon, title, description, action, alone = false }: EmptyStateProps) {
  if (!usePhoneLayout()) return <StateTile icon={icon} title={title} text={description} action={action} />
  return (
    <div className={cx('flex flex-col items-center gap-2 px-6 py-16 text-center', alone && 'min-h-[60dvh] justify-center')}>
      {icon ? (
        <span className="mb-1 flex size-8 items-center justify-center text-ink-faint [&>svg]:size-8">
          {icon}
        </span>
      ) : null}
      <p className="type-17 font-semibold text-ink">{title}</p>
      {description ? (
        <div className="max-w-sm text-sm text-ink-faint phone:type-15">{description}</div>
      ) : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  )
}

type BadgeTone = 'neutral' | 'accent' | 'positive' | 'caution' | 'critical'

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-surface-high text-ink-faint',
  accent: 'bg-accent-wash text-accent',
  positive: 'bg-positive/15 text-positive',
  caution: 'bg-caution/15 text-caution',
  critical: 'bg-critical/15 text-critical',
}

export function Badge({
  tone = 'neutral',
  icon,
  children,
}: {
  tone?: BadgeTone
  icon?: ReactNode
  children: ReactNode
}) {
  // On larger screens the chip of every state, 11 px on 16 % of its colour.
  if (!usePhoneLayout()) return <Tag tone={tone === 'neutral' ? undefined : tone} icon={icon}>{children}</Tag>
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        BADGE_TONES[tone],
      )}
    >
      {icon}
      {children}
    </span>
  )
}

/** How many things wait, in amber, on the corner of what leads to them. The caller places it. */
export function CountDot({ count, className }: { count: number; className?: string }) {
  return <span className={cx('count-dot', className)}>{count > 99 ? '99+' : count}</span>
}

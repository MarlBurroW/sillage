import { formatClock } from '../../lib/format'
import { useNow } from '../../lib/now'
import type { Signal } from '../../lib/signals'
import { SIGNAL_DOT, SIGNAL_ICONS, SIGNAL_TEXT } from '../chat/Signals'
import { cx } from '../ui'

/** One state in words or elapsed time and the other signals as figures, on either host. */
export function SessionActivity({ lead, figures, rest, turnStartedAt }: {
  lead: Signal | null; figures: Signal[]; rest?: string | null; turnStartedAt?: number | null
}) {
  const clock = lead?.kind === 'running' && turnStartedAt != null ? turnStartedAt : null
  return <>
    {lead ? (
      <span className={cx('session-line-lead', clock === null && SIGNAL_TEXT[lead.family])} data-signals={lead.kind}>
        <i className={cx('session-line-dot', SIGNAL_DOT[lead.family])} data-working={lead.family === 'working' ? '' : undefined} />
        {clock === null ? <span className="truncate">{lead.label}</span> : <Clock since={clock} />}
      </span>
    ) : rest ? <span className="truncate text-ink-faint">{rest}</span> : null}
    {figures.map((signal) => {
      const Icon = SIGNAL_ICONS[signal.kind]
      return <span key={signal.kind} data-signals={signal.kind} className={cx('session-line-figure', SIGNAL_TEXT[signal.family])}><Icon size={13} aria-hidden />{signal.count}</span>
    })}
  </>
}

/** Ticks by itself, so that the line around it is drawn once per change and not once per second. */
function Clock({ since }: { since: number }) {
  const now = useNow(1000)
  return <span className="tabular-nums">{formatClock(now - since)}</span>
}

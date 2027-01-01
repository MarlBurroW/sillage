import { formatDateTime, formatListDate } from '../../lib/dates'
import { formatClock } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { typingIndicator } from '../../lib/typing-indicator'
import { TypingIndicator } from '../chat/TypingIndicator'

/** Shorter than this, a call is over before one has read how long it takes. */
const WORTH_COUNTING_MS = 5_000

/** « · 2:14 », counted while it is on screen; `bare`, the clock alone. */
export function Elapsed({ since, bare = false }: { since: number; bare?: boolean }) {
  const spent = Math.max(0, useNow(1_000) - since)
  if (bare) return <span>{formatClock(spent)}</span>
  return spent >= WORTH_COUNTING_MS ? <span className="-ml-0.5 shrink-0 tabular-nums">· {formatClock(spent)}</span> : null
}

export function SessionTime({ updatedAt, working, since, waiting, unread, problem }: {
  updatedAt: number
  working?: string
  since?: number
  waiting: boolean
  unread: boolean
  problem?: string
}) {
  const t = useTranslate()
  const wave = typingIndicator.use()
  return (
    <span className="list-line-end">
      {working && since !== undefined ? <Elapsed since={since} bare /> : null}
      {working
        ? <span role="img" aria-label={working} className="flex text-accent"><TypingIndicator variant={wave} size={17} /></span>
        : <time dateTime={new Date(updatedAt).toISOString()} title={formatDateTime(updatedAt)}>{formatListDate(updatedAt)}</time>}
      {waiting ? <i role="img" aria-label={t('signal.awaiting')} className="list-line-dot" data-waiting="" />
        : problem ? <i role="img" aria-label={problem} className="list-line-dot" style={{ background: 'var(--sg-critical)' }} />
          : unread && !working ? <i role="img" aria-label={t('sessionRows.unread')} className="list-line-dot" /> : null}
    </span>
  )
}

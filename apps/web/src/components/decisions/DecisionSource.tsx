import { CalendarClock, FolderGit2, KanbanSquare, Webhook } from 'lucide-react'
import type { DecisionDto, DecisionSourceKind } from '@sillage/protocol'
import type { translate } from '../../lib/i18n'
import { locale, useTranslate } from '../../lib/i18n'
import { relativeDate } from '../../lib/dates'
import { formatAgo } from '../../lib/format'
import { cx } from '../ui'

const ICONS: Record<DecisionSourceKind, typeof Webhook> = {
  schedule: CalendarClock,
  webhook: Webhook,
  board: KanbanSquare,
  worktree: FolderGit2,
}

/** Request origin: task, automation, issue, or branch plus project. */
export function DecisionSourceLine({ decision, className }: { decision: DecisionDto; className?: string }) {
  const t = useTranslate()
  const Icon = ICONS[decision.source.kind]
  return (
    <p className={cx('flex min-w-0 items-center gap-1.5 text-xs text-ink-faint', className)}>
      <Icon size={13} className="shrink-0" />
      <span className="truncate">
        {[decision.source.label, decision.projectName, t('decision.ago', { ago: formatAgo(Date.now() - decision.createdAt) })].filter(Boolean).join(' · ')}
      </span>
    </p>
  )
}

/** The same on larger screens: each part apart, the longest giving way. */
export function DecisionFrom({ decision }: { decision: DecisionDto }) {
  const Icon = ICONS[decision.source.kind]
  return (
    <p className="desk-decision-from">
      <span className="flex min-w-0 items-center gap-1.5"><Icon size={14} aria-hidden="true" className="shrink-0" /><span className="truncate">{decision.source.label}</span></span>
      <span className="max-w-full truncate">{decision.projectName}</span>
      <span>{relativeDate(decision.createdAt)}</span>
    </p>
  )
}

export function DecisionIcon({ decision }: { decision: DecisionDto }) {
  const Icon = ICONS[decision.source.kind]
  return <Icon size={16} aria-hidden="true" className="text-ink-soft" />
}

const UNITS = [['day', 48 * 60, 1440], ['hour', 60, 60], ['minute', 1, 1]] as const

/** « 48 min », « 22 heures », « 6 jours »: the unit one counts in, never « 163 h », and whole ones only, as every age (lib/dates.ts). */
function timeLeft(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000))
  const [unit, , size] = UNITS.find(([, from]) => minutes >= from)!
  return new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: unit === 'minute' ? 'short' : 'long' }).format(Math.floor(minutes / size))
}

/** How long a question still waits, as a card or a line of a table says it. */
export function decisionLeft(decision: Pick<DecisionDto, 'expiresAt'>, t: typeof translate, now = Date.now()): string {
  const left = decision.expiresAt - now
  return left > 0 ? t('decision.due', { left: timeLeft(left) }) : t('decision.dueNow')
}

/** Under an hour, the time that is left takes a colour. */
export const decisionHurries = (decision: Pick<DecisionDto, 'expiresAt'>, now: number) => decision.expiresAt - now < 3_600_000

/** The same on a phone. */
export function decisionDue(decision: DecisionDto, t: typeof translate): string {
  const left = decision.expiresAt - Date.now()
  return left > 0 ? t('decision.expiresIn', { left: formatAgo(left) }) : t('decision.expiring')
}

import { Bell, CircleCheck, CircleMinus, CircleX, History, LoaderCircle, TimerOff } from 'lucide-react'
import { useState } from 'react'
import type { ScheduleRunStatus, ScheduledRunDto } from '@sillage/protocol'
import { formatDateTime, formatMoment, relativeDate } from '../../lib/dates'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { recentScheduleRuns } from '../../lib/schedules'
import { cx } from '../ui'
import { TooltipButton } from '../ui/Tooltip'

export const RUN_STATUS = {
  checking: { label: 'schedule.run.checking', icon: LoaderCircle, tone: 'text-accent', bar: 'bg-accent' },
  running: { label: 'schedule.run.running', icon: LoaderCircle, tone: 'text-accent', bar: 'bg-accent' },
  succeeded: { label: 'schedule.run.succeeded', icon: CircleCheck, tone: 'text-positive', bar: 'bg-positive' },
  failed: { label: 'schedule.run.failed', icon: CircleX, tone: 'text-critical', bar: 'bg-critical' },
  timed_out: { label: 'schedule.run.timedOut', icon: TimerOff, tone: 'text-caution', bar: 'bg-caution' },
  skipped: { label: 'schedule.run.skipped', icon: CircleMinus, tone: 'text-ink-faint', bar: 'bg-line-strong' },
  notified: { label: 'schedule.run.notified', icon: Bell, tone: 'text-positive', bar: 'bg-positive' },
} satisfies Record<ScheduleRunStatus, { label: MessageKey; icon: typeof Bell; tone: string; bar: string }>

/** A preview changes the readout, never the task state or the order of its history. */
export function RunStrip({ runs, open, onToggle }: {
  runs: ScheduledRunDto[]
  open: boolean
  onToggle: () => void
}) {
  const t = useTranslate()
  const [hovered, setHovered] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const recent = recentScheduleRuns(runs)
  const preview = recent.find((entry) => entry.id === (hovered ?? focused))
  const current = preview ?? runs[0]
  const { icon: Icon, tone } = current ? RUN_STATUS[current.status] : { icon: History, tone: 'text-ink-faint' }
  const history = t('schedule.history', { count: runs.length })
  return (
    <div className="col-span-full row-start-2 min-w-0 @min-[36rem]:col-span-1 @min-[36rem]:col-start-2 @min-[36rem]:row-start-1">
      <TooltipButton
        className="flex min-h-6 w-full flex-wrap items-center justify-between gap-x-1 rounded text-xs text-ink-soft hover:text-ink"
        aria-label={history}
        aria-expanded={open}
        title={history}
        onClick={onToggle}
      >
        <span className="flex items-center gap-1.5">
          <Icon size={14} className={tone} />
          <span className={cx('first-letter:uppercase', current?.status !== 'succeeded' && tone)}>
            {current ? t(RUN_STATUS[current.status].label) : t('schedule.history.empty')}
          </span>
        </span>
        {current && <span className="tabular-nums">{preview ? formatMoment(preview.startedAt) : relativeDate(current.startedAt)}</span>}
      </TooltipButton>
      {current && (
        <div className="flex" onPointerLeave={() => setHovered(null)}>
          {recent.map((entry) => (
            <button
              type="button"
              key={entry.id}
              aria-label={t('schedule.run.preview', { status: t(RUN_STATUS[entry.status].label), date: formatDateTime(entry.startedAt) })}
              aria-pressed={entry.id === current.id}
              onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHovered(entry.id) }}
              onFocus={() => setFocused(entry.id)}
              onBlur={() => setFocused(null)}
              onClick={(event) => event.currentTarget.focus()}
              className="group flex h-6 max-w-7 min-w-0 flex-1 items-center px-[1.5px] pointer-coarse:h-8"
            >
              <span className={cx(
                'h-2.5 w-full rounded-[2px] opacity-75 group-aria-pressed:h-4 group-aria-pressed:opacity-100',
                RUN_STATUS[entry.status].bar,
                entry.status === 'failed' && 'min-h-3.5 opacity-100',
                entry.status === 'skipped' && '[mask-image:repeating-linear-gradient(130deg,black_0_2px,transparent_2px_5px)]',
              )} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

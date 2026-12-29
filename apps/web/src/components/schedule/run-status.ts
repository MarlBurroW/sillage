import { Bell, CircleCheck, CircleMinus, CircleX, LoaderCircle, TimerOff } from 'lucide-react'
import type { ScheduleRunStatus } from '@sillage/protocol'
import type { MessageKey } from '../../lib/i18n'

/** How a run went, drawn: a phone's rows give each its icon. */
export const RUN_STATUS = {
  checking: { label: 'schedule.run.checking', icon: LoaderCircle, tone: 'text-accent' },
  running: { label: 'schedule.run.running', icon: LoaderCircle, tone: 'text-accent' },
  succeeded: { label: 'schedule.run.succeeded', icon: CircleCheck, tone: 'text-positive' },
  failed: { label: 'schedule.run.failed', icon: CircleX, tone: 'text-critical' },
  timed_out: { label: 'schedule.run.timedOut', icon: TimerOff, tone: 'text-caution' },
  skipped: { label: 'schedule.run.skipped', icon: CircleMinus, tone: 'text-ink-faint' },
  notified: { label: 'schedule.run.notified', icon: Bell, tone: 'text-positive' },
} satisfies Record<ScheduleRunStatus, { label: MessageKey; icon: typeof Bell; tone: string }>

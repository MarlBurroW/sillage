import { Bell, BellOff, FlaskConical, History, Pause, Pencil, Play, ShieldAlert, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { ScheduledTaskDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useSourceMute } from '../../lib/notifications'
import { automationPath, useAutomationOrigin } from '../../lib/schedules'
import { useCurrentUser } from '../../lib/session'
import { MENU_KITS, type MenuKit } from '../menu-kits'
import type { TaskActs } from './use-task-acts'

/** Whether its notifications are silenced, and how to change it: for whoever gets them, the one it belongs to. */
export function useTaskMute(task: ScheduledTaskDto) {
  const { data: user } = useCurrentUser()
  const mute = useSourceMute({ type: 'schedule', id: task.id })
  return user?.id === task.userId ? mute : null
}

/** The windows a line, its menu or its page ask for. */
export interface TaskAsks {
  edit: (task: ScheduledTaskDto) => void
  review: (task: ScheduledTaskDto) => void
  remove: (task: ScheduledTaskDto) => void
}

/**
 * What one does with an automation, under « Plus » and under a right click on its line. On its own
 * page (`onPage`) the keys of the bar already do the half of it: `rename` is for a webhook, whose
 * settings are the page itself.
 */
export function TaskMenu({ task, acts, asks, kind, onPage = false, rename }: {
  task: ScheduledTaskDto
  acts: TaskActs
  asks: TaskAsks
  kind: MenuKit
  onPage?: boolean
  rename?: () => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const mute = useTaskMute(task)
  const { Item, Separator } = MENU_KITS[kind]
  const { webhook } = task
  const check = webhook ? null : task.check
  const running = acts.running(task)
  const on = acts.on(task)
  const origin = useAutomationOrigin()
  const open = (search = '') => void navigate(`${automationPath(task)}${search}`, { state: origin })
  return (
    <>
      {rename ? <Item icon={<Pencil size={16} />} onSelect={rename}>{t('automation.name.edit')}</Item> : null}
      {onPage ? null : webhook
        ? <Item icon={<SlidersHorizontal size={16} />} onSelect={() => open()}>{t('automation.action.configure')}</Item>
        : <Item icon={<Pencil size={16} />} onSelect={() => asks.edit(task)}>{t('schedule.action.edit')}</Item>}
      {check && !check.approved ? <Item icon={<ShieldAlert size={16} />} onSelect={() => asks.review(task)}>{t('schedule.check.review')}</Item> : null}
      {!onPage && !webhook && kind === 'context' ? <Item icon={<Play size={16} />} disabled={running} onSelect={() => acts.run(task)}>{t('schedule.action.runNow')}</Item> : null}
      {check ? <Item icon={<FlaskConical size={16} />} disabled={running} onSelect={() => acts.run(task, { skipCheck: true })}>{t('schedule.action.runWithoutCheck')}</Item> : null}
      {onPage ? null : <Item icon={<History size={16} />} onSelect={() => open(webhook ? '?view=history' : '')}>{t('automations.runs.menu', { count: task.runCount })}</Item>}
      {/* A webhook's page has it in its bar. */}
      {(onPage && !webhook) || kind === 'context' ? (
        <Item icon={on ? <Pause size={16} /> : <Play size={16} />} disabled={!canSwitch(task)} onSelect={() => acts.toggle(task)}>{t(on ? 'schedule.action.pause' : 'schedule.action.resume')}</Item>
      ) : null}
      {!onPage && mute ? (
        <Item icon={mute.muted ? <Bell size={16} /> : <BellOff size={16} />} disabled={mute.busy} onSelect={mute.toggle}>{t(mute.muted ? 'notifications.mute.restore' : 'notifications.mute.silence')}</Item>
      ) : null}
      <Separator />
      <Item icon={<Trash2 size={16} />} tone="critical" onSelect={() => asks.remove(task)}>{t('schedule.action.delete')}</Item>
    </>
  )
}

/** A one-time task that has run needs another date, in its window, before it can be on again. */
export const canSwitch = (task: ScheduledTaskDto) => task.enabled || task.cadence.kind !== 'once' || task.lastRunAt === null

import type { ScheduledTaskDto } from '@sillage/protocol'
import { BellOff, Clock3, FlaskConical, Pause, Pencil, Play, Trash2, TriangleAlert, Webhook } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatDayTime, relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useIsMuted } from '../../lib/notifications'
import { SCHEDULE_STATE_LABELS, useAutomationPaths } from '../../lib/schedules'
import { AgentIcon } from '../AgentIcon'
import { RUN_STATUS } from '../schedule/run-status'
import { TaskDeletion } from '../schedule/TaskDeletion'
import { useTaskControls } from '../schedule/use-task-controls'
import { ContextMenu, ContextMenuItem, cx, Switch } from '../ui'

/**
 * An automation in the list of a phone: when it runs next and how it went last time, with its switch
 * under the thumb. A tap opens its page; held, it gives the rest.
 */
export function AutomationRow({ task, onEdit }: { task: ScheduledTaskDto; onEdit: () => void }) {
  const t = useTranslate()
  const paths = useAutomationPaths()
  const { state, check, running, runNow, runWithoutCheck, canToggle, toggle, remove, error } = useTaskControls(task)
  const muted = useIsMuted()({ type: 'schedule', id: task.id })
  const [confirming, setConfirming] = useState(false)
  const last = task.runs[0]
  const next = state === 'approval' || state === 'done' || state === 'running' ? t(SCHEDULE_STATE_LABELS[state])
    : !task.enabled ? t('schedule.state.paused')
      : task.webhook ? t('automation.badge.webhook')
        : task.nextRunAt ? formatDayTime(task.nextRunAt) : t(SCHEDULE_STATE_LABELS[state])
  const Icon = task.webhook ? Webhook : task.enabled ? Clock3 : Pause
  return (
    <>
      <ContextMenu title={task.name} trigger={
        <li className="automation-row" data-schedule={task.name}>
          <Link to={paths.task(task.id)} className="list-line min-w-0 flex-1">
            <AgentIcon agent={task.agent} size={24} />
            <span className="list-line-text">
              <span className="list-line-title">{task.name}</span>
              <span className={cx('list-line-detail', state === 'approval' && 'text-caution')}>
                <Icon size={13} aria-hidden className="shrink-0" />
                <span className="shrink-0">{next}</span>
                {last && state !== 'running' ? (
                  <span className={cx('truncate', (last.status === 'failed' || last.status === 'timed_out') && RUN_STATUS[last.status].tone)}>
                    · {t(RUN_STATUS[last.status].label)} {relativeDate(last.startedAt)}
                  </span>
                ) : null}
                {muted ? <BellOff size={13} aria-label={t('notifications.mute.restore')} className="shrink-0" /> : null}
                {task.webhook?.trippedAt ? <TriangleAlert size={13} aria-label={t('schedule.state.failed')} className="shrink-0 text-caution" /> : null}
              </span>
              {error ? <span role="alert" className="type-13 block text-critical">{error.message}</span> : null}
            </span>
          </Link>
          <Switch label={t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')} checked={task.enabled} disabled={!canToggle} onCheckedChange={toggle} />
        </li>
      }>
        {task.webhook ? null : <ContextMenuItem icon={<Play size={14} />} disabled={running} onSelect={runNow}>{t('schedule.action.runNow')}</ContextMenuItem>}
        {check ? <ContextMenuItem icon={<FlaskConical size={14} />} disabled={running} onSelect={runWithoutCheck}>{t('schedule.action.runWithoutCheck')}</ContextMenuItem> : null}
        {task.webhook ? null : <ContextMenuItem icon={<Pencil size={14} />} onSelect={onEdit}>{t('schedule.action.edit')}</ContextMenuItem>}
        <ContextMenuItem tone="critical" icon={<Trash2 size={14} />} onSelect={() => setConfirming(true)}>{t('schedule.action.delete')}</ContextMenuItem>
      </ContextMenu>
      <TaskDeletion task={task} remove={remove} open={confirming} onOpenChange={setConfirming} />
    </>
  )
}

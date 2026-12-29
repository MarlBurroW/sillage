import { conversationPath, type ProjectDto, type ScheduledRunDto, type ScheduledTaskDto } from '@sillage/protocol'
import { Ellipsis, FlaskConical, Pencil, Play, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { cronToHuman } from '../../lib/cron'
import { formatDayTime, relativeDate } from '../../lib/dates'
import { locale, useTranslate } from '../../lib/i18n'
import { describeCadence, SCHEDULE_STATE_LABELS } from '../../lib/schedules'
import { AgentIcon } from '../AgentIcon'
import { NotificationMuteToggle } from '../notifications/NotificationMuteToggle'
import { RUN_STATUS } from '../schedule/run-status'
import { TaskDeletion } from '../schedule/TaskDeletion'
import { TaskNotices } from '../schedule/TaskNotices'
import { useTaskControls } from '../schedule/use-task-controls'
import { ClampedBlock, cx, ListGroup, ListRow, Menu, MenuItem, ScreenButton, Switch } from '../ui'
import { Pressable } from '../ui/Pressable'
import { PhoneScreen } from './PhoneScreen'

/** A scheduled task on a phone: whether it is on, when it runs, what it asks, and how each run went. */
export function AutomationScreen({ task, project, onEdit, onDeleted }: {
  task: ScheduledTaskDto
  project: ProjectDto | null
  onEdit: () => void
  onDeleted: () => void
}) {
  const t = useTranslate()
  const { state, check, running, runNow, runWithoutCheck, canToggle, toggle, remove, error } = useTaskControls(task)
  const [confirming, setConfirming] = useState(false)
  return (
    <PhoneScreen title={task.name} mark={<AgentIcon agent={task.agent} size={24} />} detail={<span className="truncate">{project?.name ?? t('schedule.personal.one')}</span>}
      memory={`automation:${task.id}`} contentClassName="px-3 pt-2" data-schedule={task.name}
      actions={<>
        <ScreenButton label={t('schedule.action.runNow')} disabled={running} onClick={runNow}><Play /></ScreenButton>
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis /></ScreenButton>}>
          <MenuItem icon={<Pencil size={16} />} onSelect={onEdit}>{t('schedule.action.edit')}</MenuItem>
          {check ? <MenuItem icon={<FlaskConical size={16} />} disabled={running} onSelect={runWithoutCheck}>{t('schedule.action.runWithoutCheck')}</MenuItem> : null}
          <NotificationMuteToggle menu taskId={task.id} ownerId={task.userId} />
          <MenuItem tone="critical" icon={<Trash2 size={16} />} onSelect={() => setConfirming(true)}>{t('schedule.action.delete')}</MenuItem>
        </Menu>
      </>}
      over={<TaskDeletion task={task} remove={remove} open={confirming} onOpenChange={setConfirming} onDeleted={onDeleted} />}>
      <div className="flex flex-col gap-4">
        <TaskNotices task={task} error={error} />
        <ListGroup>
          <ListRow title={t(SCHEDULE_STATE_LABELS[state])} trailing={<Switch label={t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')} checked={task.enabled} disabled={!canToggle} onCheckedChange={toggle} />} />
          <ListRow title={t('schedule.fact.cadence')} value={describeCadence(task.cadence, (expression) => cronToHuman(expression, locale()))} className="[&>.type-14]:whitespace-normal [&>.type-14]:text-right" />
          <ListRow title={t('schedule.fact.next')} value={task.nextRunAt ? formatDayTime(task.nextRunAt) : t('schedule.fact.none')} />
          {check ? <ListRow title={t('schedule.fact.check')} value={t(check.approved ? 'schedule.fact.checkValue' : 'schedule.fact.checkPending', { seconds: check.timeoutSeconds })} /> : null}
          <ListRow title={t('schedule.fact.limit')} value={t('schedule.fact.limitValue', { minutes: task.maxDurationMinutes, overlap: t(task.overlapPolicy === 'skip' ? 'schedule.form.overlap.skip' : 'schedule.form.overlap.wait') })} className="[&>.type-14]:whitespace-normal [&>.type-14]:text-right" />
        </ListGroup>
        <section aria-label={t('schedule.form.prompt')}>
          <h2 className="list-heading px-3.5">{t('schedule.form.prompt')}</h2>
          <ClampedBlock max="14rem" title={task.name} className="type-14 rounded-[14px] bg-sunken px-3.5 py-3 wrap-anywhere whitespace-pre-wrap text-ink-soft">{task.prompt}</ClampedBlock>
        </section>
        <section aria-label={t('schedule.history', { count: task.runs.length })}>
          <h2 className="list-heading px-3.5">{t('schedule.history', { count: task.runs.length })}</h2>
          {task.runs.length === 0 ? <p className="type-14 px-3.5 py-1 text-ink-faint">{t('schedule.history.empty')}</p>
            : <ul className="-mx-3">{task.runs.map((run) => <Run key={run.id} run={run} projectId={task.projectId} />)}</ul>}
        </section>
      </div>
    </PhoneScreen>
  )
}

/** One run: how it went, when, and why it stopped; it opens its session when it had one. */
function Run({ run, projectId }: { run: ScheduledRunDto; projectId: string | null }) {
  const t = useTranslate()
  const status = RUN_STATUS[run.status]
  const Icon = status.icon
  const why = run.error ?? (run.status === 'skipped' && run.check ? t('schedule.run.byCheck') : run.trigger === 'manual' ? t('schedule.run.manual') : null)
  return (
    <li>
      <Pressable to={run.conversationId ? conversationPath({ projectId, id: run.conversationId }) : undefined} className="list-line">
        <Icon aria-hidden size={24} strokeWidth={1.6} className={cx(status.tone, (run.status === 'running' || run.status === 'checking') && 'motion-safe:animate-spin')} />
        <span className="list-line-text">
          <span className="list-line-title first-letter:uppercase">{t(status.label)}</span>
          {why ? <span className="list-line-detail whitespace-normal"><span className="line-clamp-3 wrap-anywhere">{why}</span></span> : null}
          {run.modelAliasMoved ? <span className="type-13 block text-caution">{t('activity.modelAliasMoved', { alias: run.modelAliasMoved.alias, model: run.modelAliasMoved.model, previous: run.modelAliasMoved.previous })}</span> : null}
        </span>
        <span className="list-line-end"><time dateTime={new Date(run.startedAt).toISOString()} aria-label={relativeDate(run.startedAt)}>{formatDayTime(run.startedAt)}</time></span>
      </Pressable>
    </li>
  )
}

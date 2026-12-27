import { ArrowUpRight, BellOff, ChevronRight, Clock3, Ellipsis, FlaskConical, History, Pause, Pencil, Play, SlidersHorizontal, Trash2, TriangleAlert, Webhook, Zap } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, type ScheduledRunDto, type ScheduledTaskDto } from '@sillage/protocol'
import { cronToHuman } from '../../lib/cron'
import { formatDateTime, formatDayTime, relativeDate } from '../../lib/dates'
import { locale, useTranslate } from '../../lib/i18n'
import { useIsMuted } from '../../lib/notifications'
import {
  SCHEDULE_STATE_LABELS,
  SCHEDULE_STATE_TONES,
  type ScheduleState,
  describeCadence,
  useAutomationPaths,
} from '../../lib/schedules'
import { AgentIcon } from '../AgentIcon'
import { NotificationMuteToggle } from '../notifications/NotificationMuteToggle'
import { Badge, Button, ClampedBlock, Fact, IconButton, Menu, MenuItem, MenuSeparator, Switch, cx } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { RUN_STATUS, RunStrip } from './RunStrip'
import { TaskDeletion } from './TaskDeletion'
import { TaskNotices } from './TaskNotices'
import { useTaskControls } from './use-task-controls'

/**
 * A task with its facts, controls and run history: one per task on the automations list, alone on
 * the task's own page.
 */
export function TaskCard({ task, onEdit, standalone = false, onDeleted }: {
  task: ScheduledTaskDto
  onEdit: () => void
  /** Its own page opens with the history shown: the runs are what one comes to read. */
  standalone?: boolean
  /** The page showing only this task leaves once it is gone. */
  onDeleted?: () => void
}) {
  const t = useTranslate()
  const { state, check, running, starting, runNow, runWithoutCheck, canToggle, toggle, remove, error } = useTaskControls(task)
  const paths = useAutomationPaths()
  const [historyOpen, setHistoryOpen] = useState(standalone)
  const [detailsOpen, setDetailsOpen] = useState(standalone)
  const [confirming, setConfirming] = useState(false)
  const webhook = task.webhook

  return (
    <li className={cx('surface @container flex min-w-0 flex-col gap-3 rounded-lg border border-line', standalone ? 'p-4' : 'px-3 py-2.5')} data-schedule={task.name}>
      {standalone ? (
        <div className="flex flex-wrap items-center gap-2">
          <AgentIcon agent={task.agent} size={16} />
          <h2 className="min-w-0 flex-1 font-medium break-words">{task.name}</h2>
          <Badge tone={SCHEDULE_STATE_TONES[state]}>{t(SCHEDULE_STATE_LABELS[state])}</Badge>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 @min-[36rem]:grid-cols-[minmax(0,1fr)_34%_max-content] @min-[36rem]:gap-x-4">
          <TaskHeading task={task} state={state} open={detailsOpen} onToggle={() => setDetailsOpen(!detailsOpen)} />
          <RunStrip runs={task.runs} open={historyOpen} onToggle={() => setHistoryOpen(!historyOpen)} />
          <div className="col-start-2 row-start-1 flex items-center justify-end md:gap-1 @min-[36rem]:min-w-28 @min-[36rem]:pointer-coarse:min-w-36 @min-[36rem]:col-start-3">
            {webhook ? (
              <Tooltip label={t('automation.action.configure')}>
                <Link to={paths.task(task.id)} aria-label={t('automation.action.configure')} className="grid size-11 place-items-center rounded-md text-ink-soft hover:bg-surface-high md:size-7 pointer-coarse:size-11">
                  <SlidersHorizontal size={16} />
                </Link>
              </Tooltip>
            ) : state !== 'running' && (
              <IconButton size="sm" label={t('schedule.action.runNow')} disabled={starting} onClick={runNow}>
                <Play size={16} />
              </IconButton>
            )}
            <Switch label={t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')} checked={task.enabled} disabled={!canToggle} onCheckedChange={toggle} />
            <Menu trigger={<IconButton size="sm" label={t('actions.more')}><Ellipsis size={17} /></IconButton>}>
              {!webhook && <MenuItem icon={<Pencil size={15} />} onSelect={onEdit}>{t('schedule.action.edit')}</MenuItem>}
              {check && (
                <MenuItem icon={<FlaskConical size={15} />} disabled={running} onSelect={runWithoutCheck}>
                  {t('schedule.action.runWithoutCheck')}
                </MenuItem>
              )}
              <MenuItem icon={<History size={15} />} onSelect={() => setHistoryOpen(!historyOpen)}>{t('schedule.history', { count: task.runs.length })}</MenuItem>
              <NotificationMuteToggle menu taskId={task.id} ownerId={task.userId} />
              <MenuSeparator />
              <MenuItem tone="critical" icon={<Trash2 size={15} />} onSelect={() => setConfirming(true)}>{t('schedule.action.delete')}</MenuItem>
            </Menu>
          </div>
        </div>
      )}

      {detailsOpen && (
        <>
          <dl className="grid gap-x-6 gap-y-1 text-xs text-ink-soft sm:grid-cols-2">
            <Fact label={t('schedule.fact.cadence')}>
              {describeCadence(task.cadence, (expression) => cronToHuman(expression, locale()))}
            </Fact>
            {webhook ? null : (
              <Fact label={t('schedule.fact.next')}>
                {task.nextRunAt ? formatDayTime(task.nextRunAt) : t('schedule.fact.none')}
              </Fact>
            )}
            <Fact label={t('schedule.fact.last')}>
              {task.lastRunAt ? relativeDate(task.lastRunAt) : t('schedule.fact.never')}
            </Fact>
            {check ? (
              <Fact label={t('schedule.fact.check')}>
                {t(check.approved ? 'schedule.fact.checkValue' : 'schedule.fact.checkPending', { seconds: check.timeoutSeconds })}
              </Fact>
            ) : null}
            <Fact label={t('schedule.fact.limit')}>
              {t('schedule.fact.limitValue', {
                minutes: task.maxDurationMinutes,
                overlap: t(task.overlapPolicy === 'skip' ? 'schedule.form.overlap.skip' : 'schedule.form.overlap.wait'),
              })}
            </Fact>
          </dl>

          <ClampedBlock max="14rem" title={task.name} className="rounded-md bg-sunken px-3 py-2 text-xs wrap-anywhere whitespace-pre-wrap text-ink-soft">
            {task.prompt}
          </ClampedBlock>
        </>
      )}

      <TaskNotices task={task} error={error} />

      {standalone && (
        <div className="flex flex-wrap items-center gap-1 border-t border-line pt-3">
          <Button
            variant="secondary"
            size="sm"
            icon={<Zap size={14} />}
            disabled={running}
            onClick={runNow}
          >
            {t('schedule.action.runNow')}
          </Button>
          {/* Try the task when the check reports “nothing to do” or is wrong. */}
          {check ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<FlaskConical size={14} />}
              disabled={running}
              onClick={runWithoutCheck}
            >
              {t('schedule.action.runWithoutCheck')}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            icon={task.enabled ? <Pause size={14} /> : <Play size={14} />}
            disabled={!canToggle}
            onClick={toggle}
          >
            {t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')}
          </Button>
          <Button variant="ghost" size="sm" icon={<Pencil size={14} />} onClick={onEdit}>
            {t('schedule.action.edit')}
          </Button>
          <span className="ml-auto flex items-center gap-1">
            <NotificationMuteToggle taskId={task.id} ownerId={task.userId} />
            <IconButton label={t('schedule.action.delete')} onClick={() => setConfirming(true)}>
              <Trash2 size={16} />
            </IconButton>
          </span>
        </div>
      )}

      {(standalone || historyOpen) && (
        <div>
          {standalone && (
            <button
              type="button"
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen((current) => !current)}
              className="flex min-h-9 items-center gap-1 rounded px-1 text-xs text-ink-faint transition-colors hover:text-ink-soft"
            >
              <ChevronRight size={12} className={cx('transition-transform', historyOpen && 'rotate-90')} />
              {t('schedule.history', { count: task.runs.length })}
            </button>
          )}
          {historyOpen ? (
            task.runs.length === 0 ? (
              <p className="px-1 py-1 text-xs text-ink-faint">{t('schedule.history.empty')}</p>
            ) : (
              <ul className="flex flex-col">
                {task.runs.map((entry) => (
                  <RunRow key={entry.id} run={entry} projectId={task.projectId} />
                ))}
              </ul>
            )
          ) : null}
        </div>
      )}

      <TaskDeletion task={task} remove={remove} open={confirming} onOpenChange={setConfirming} onDeleted={onDeleted} />
    </li>
  )
}


function TaskHeading({ task, state, open, onToggle }: { task: ScheduledTaskDto; state: ScheduleState; open: boolean; onToggle: () => void }) {
  const t = useTranslate()
  const isMuted = useIsMuted()
  const muted = isMuted({ type: 'schedule', id: task.id })
  const webhook = task.webhook
  const subtitle = state === 'approval' || state === 'done' ? t(SCHEDULE_STATE_LABELS[state])
    : !task.enabled ? t('schedule.state.paused')
    : webhook ? t('automation.badge.webhook')
    : task.nextRunAt ? formatDayTime(task.nextRunAt) : t(SCHEDULE_STATE_LABELS[state])
  return (
    <div className="flex min-w-0 items-center gap-2.5 @min-[36rem]:gap-3">
      <AgentIcon agent={task.agent} size={21} />
      <div className="min-w-0">
        <h2 className="text-sm font-semibold">
          <button type="button" className={cx('max-w-full text-left wrap-anywhere hover:text-accent', !open && 'line-clamp-2')} aria-expanded={open} onClick={onToggle}>
            {task.name}
          </button>
        </h2>
        <div className="mt-1 flex items-center gap-1.5 text-xs text-ink-soft">
          {webhook ? <Webhook size={13} aria-label={t('automation.badge.webhook')} /> : !task.enabled ? <Pause size={13} /> : <Clock3 size={13} />}
          <span className={cx(state === 'approval' && 'text-caution')}>{subtitle}</span>
          {state === 'failed' && task.runs[0]?.status === 'skipped' && (
            <Tooltip label={t('schedule.state.failed')}>
              <TriangleAlert size={13} className="shrink-0 text-critical" aria-label={t('schedule.state.failed')} />
            </Tooltip>
          )}
          {muted && <BellOff size={13} className="shrink-0 text-caution" aria-label={t('notifications.mute.restore')} />}
        </div>
      </div>
    </div>
  )
}

function RunRow({ run, projectId }: { run: ScheduledRunDto; projectId: string | null }) {
  const t = useTranslate()
  const body = (
    <>
      <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', RUN_STATUS[run.status].bar, (run.status === 'running' || run.status === 'checking') && 'animate-pulse')} />
      <span className="shrink-0 tabular-nums" title={formatDateTime(run.startedAt)}>
        {formatDayTime(run.startedAt)}
      </span>
      <span className="shrink-0 text-ink-soft">{t(RUN_STATUS[run.status].label)}</span>
      {run.trigger === 'manual' ? <span className="shrink-0">{t('schedule.run.manual')}</span> : null}
      {/* Skipped by its script: “nothing to do”, not an anomaly like overlap. */}
      {run.status === 'skipped' && run.check ? <span className="shrink-0">{t('schedule.run.byCheck')}</span> : null}
      {/* Under a finger there is no tooltip to read the rest in. */}
      {run.error ? <span className="min-w-0 truncate pointer-coarse:line-clamp-4 pointer-coarse:basis-full pointer-coarse:pl-3.5 pointer-coarse:whitespace-normal pointer-coarse:wrap-anywhere" title={run.check?.stdout || run.error}>{run.error}</span> : null}
    </>
  )
  const className = 'flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 rounded px-1 py-1 text-xs text-ink-faint'
  const moved = run.modelAliasMoved

  return (
    <li>
      {/* Written out rather than behind a tooltip: it happens once per alias and generation, and
          touch screens have no hover to reveal it. */}
      {moved ? (
        <p className="flex items-start gap-2 px-1 pt-1.5 text-xs sg-notice sg-notice-caution sg-notice-message" data-model-alias-moved={moved.alias}>
          <TriangleAlert size={13} aria-hidden className="mt-px shrink-0" />
          <span className="min-w-0 break-words">{t('activity.modelAliasMoved', { alias: moved.alias, model: moved.model, previous: moved.previous })}</span>
        </p>
      ) : null}
      {run.conversationId ? (
        <Link
          to={conversationPath({ projectId, id: run.conversationId })}
          className={cx(className, 'transition-colors hover:bg-surface-high hover:text-ink')}
        >
          {body}
          <ArrowUpRight size={13} className="ml-auto shrink-0" />
        </Link>
      ) : (
        <div className={className}>{body}</div>
      )}
    </li>
  )
}

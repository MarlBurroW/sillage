import { ArrowUpRight, ChevronRight, FlaskConical, Pause, Pencil, Play, ShieldAlert, SlidersHorizontal, Trash2, TriangleAlert, Webhook, Zap } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { conversationPath, type ScheduleRunStatus, type ScheduledRunDto, type ScheduledTaskDto } from '@sillage/protocol'
import { cronToHuman } from '../../lib/cron'
import { formatDateTime, formatDayTime, relativeDate } from '../../lib/dates'
import { locale, useTranslate, type MessageKey } from '../../lib/i18n'
import {
  SCHEDULE_STATE_LABELS,
  SCHEDULE_STATE_TONES,
  describeCadence,
  scheduleState,
  useAutomationPaths,
  useDeleteSchedule,
  useRunSchedule,
  useUpdateSchedule,
} from '../../lib/schedules'
import { AgentIcon } from '../AgentIcon'
import { NotificationMuteToggle } from '../notifications/NotificationMuteToggle'
import { Badge, Banner, Button, ConfirmDialog, Fact, IconButton, cx } from '../ui'
import { CheckApprovalDialog } from './CheckReview'

const RUN_LABELS: Record<ScheduleRunStatus, MessageKey> = {
  checking: 'schedule.run.checking',
  running: 'schedule.run.running',
  succeeded: 'schedule.run.succeeded',
  failed: 'schedule.run.failed',
  timed_out: 'schedule.run.timedOut',
  skipped: 'schedule.run.skipped',
  notified: 'schedule.run.notified',
}

const RUN_DOTS: Record<ScheduleRunStatus, string> = {
  checking: 'bg-accent animate-pulse',
  running: 'bg-accent animate-pulse',
  succeeded: 'bg-positive',
  failed: 'bg-critical',
  timed_out: 'bg-caution',
  skipped: 'bg-line-strong',
  notified: 'bg-positive',
}

/**
 * A task with its facts, controls and run history: one per task on the automations list, alone on
 * the task's own page.
 */
export function TaskCard({ task, onEdit, historyOpen: initialHistoryOpen = false, onDeleted }: {
  task: ScheduledTaskDto
  onEdit: () => void
  /** Its own page opens with the history shown: the runs are what one comes to read. */
  historyOpen?: boolean
  /** The page showing only this task leaves once it is gone. */
  onDeleted?: () => void
}) {
  const t = useTranslate()
  const update = useUpdateSchedule()
  const run = useRunSchedule()
  const remove = useDeleteSchedule()
  const paths = useAutomationPaths()
  const [historyOpen, setHistoryOpen] = useState(initialHistoryOpen)
  const [confirming, setConfirming] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const state = scheduleState(task)
  const error = update.error ?? run.error ?? remove.error
  const check = task.webhook ? null : task.check
  const webhook = task.webhook
  // Newest first: the latest move is the one in effect. It stays up while its run is in the history.
  const moved = task.runs.find((entry) => entry.modelAliasMoved)

  return (
    <li className="surface flex min-w-0 flex-col gap-3 rounded-lg border border-line p-4" data-schedule={task.name}>
      <div className="flex flex-wrap items-center gap-2">
        <AgentIcon agent={task.agent} size={16} />
        <h2 className="min-w-0 flex-1 font-medium break-words">{task.name}</h2>
        {webhook ? <Badge icon={<Webhook size={12} />}>{t('automation.badge.webhook')}</Badge> : null}
        <Badge tone={SCHEDULE_STATE_TONES[state]}>{t(SCHEDULE_STATE_LABELS[state])}</Badge>
      </div>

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

      <p className="line-clamp-3 rounded-md bg-sunken px-3 py-2 text-xs whitespace-pre-wrap text-ink-soft">
        {task.prompt}
      </p>

      {webhook?.trippedAt ? (
        <Banner tone="caution">
          {t('automation.tripped', { max: webhook.maxRunsPerHour, date: formatDayTime(webhook.trippedAt) })}
        </Banner>
      ) : null}
      {moved?.modelAliasMoved ? (
        <Banner tone="caution">
          <span data-model-alias-banner={moved.modelAliasMoved.alias}>
            {t('schedule.modelAliasMoved', {
              date: formatDayTime(moved.startedAt),
              alias: moved.modelAliasMoved.alias,
              model: moved.modelAliasMoved.model,
              previous: moved.modelAliasMoved.previous,
            })}
          </span>
        </Banner>
      ) : null}
      {check && !check.approved ? (
        <Banner tone="caution">
          <span className="block font-medium">{t('schedule.check.pendingTitle')}</span>
          <span className="block">{t('schedule.check.pending')}</span>
          <Button className="mt-1.5" size="sm" variant="secondary" icon={<ShieldAlert size={14} />} onClick={() => setReviewing(true)}>
            {t('schedule.check.review')}
          </Button>
        </Banner>
      ) : null}
      {error ? <Banner>{error.message}</Banner> : null}

      <div className="flex flex-wrap items-center gap-1 border-t border-line pt-3">
        {webhook ? (
          <Link
            to={paths.task(task.id)}
            className="inline-flex h-11 items-center gap-1.5 rounded-md border border-line px-3 text-sm font-medium text-ink transition-colors hover:border-line-strong md:h-9"
          >
            <SlidersHorizontal size={14} />
            {t('automation.action.configure')}
          </Link>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            icon={<Zap size={14} />}
            disabled={run.isPending || state === 'running'}
            onClick={() => run.mutate({ id: task.id })}
          >
            {t('schedule.action.runNow')}
          </Button>
        )}
        {/* Try the task when the check reports “nothing to do” or is wrong. */}
        {check ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<FlaskConical size={14} />}
            disabled={run.isPending || state === 'running'}
            onClick={() => run.mutate({ id: task.id, skipCheck: true })}
          >
            {t('schedule.action.runWithoutCheck')}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          icon={task.enabled ? <Pause size={14} /> : <Play size={14} />}
          // An already-run one-time task has no future date: rescheduling requires choosing
          // one through the form.
          disabled={update.isPending || state === 'done'}
          onClick={() => update.mutate({ id: task.id, enabled: !task.enabled })}
        >
          {t(task.enabled ? 'schedule.action.pause' : 'schedule.action.resume')}
        </Button>
        {/* Webhooks are configured entirely on their own page; “Configure” leads there. */}
        {webhook ? null : (
          <Button variant="ghost" size="sm" icon={<Pencil size={14} />} onClick={onEdit}>
            {t('schedule.action.edit')}
          </Button>
        )}
        <span className="ml-auto flex items-center gap-1">
          <NotificationMuteToggle taskId={task.id} ownerId={task.userId} />
          <IconButton label={t('schedule.action.delete')} onClick={() => setConfirming(true)}>
            <Trash2 size={16} />
          </IconButton>
        </span>
      </div>

      <div>
        <button
          type="button"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((current) => !current)}
          className="flex min-h-9 items-center gap-1 rounded px-1 text-xs text-ink-faint transition-colors hover:text-ink-soft"
        >
          <ChevronRight size={12} className={cx('transition-transform', historyOpen && 'rotate-90')} />
          {t('schedule.history', { count: task.runs.length })}
        </button>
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

      {check && !check.approved ? (
        <CheckApprovalDialog task={task} open={reviewing} onOpenChange={setReviewing} />
      ) : null}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('schedule.delete.title', { name: task.name })}
        confirmLabel={t('schedule.action.delete')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(task.id, { onSettled: () => setConfirming(false), onSuccess: onDeleted })}
      >
        <p>{t('schedule.delete.body')}</p>
      </ConfirmDialog>
    </li>
  )
}


function RunRow({ run, projectId }: { run: ScheduledRunDto; projectId: string | null }) {
  const t = useTranslate()
  const body = (
    <>
      <span aria-hidden className={cx('size-1.5 shrink-0 rounded-full', RUN_DOTS[run.status])} />
      <span className="shrink-0 tabular-nums" title={formatDateTime(run.startedAt)}>
        {formatDayTime(run.startedAt)}
      </span>
      <span className="shrink-0 text-ink-soft">{t(RUN_LABELS[run.status])}</span>
      {run.trigger === 'manual' ? <span className="shrink-0">{t('schedule.run.manual')}</span> : null}
      {/* Skipped by its script: “nothing to do”, not an anomaly like overlap. */}
      {run.status === 'skipped' && run.check ? <span className="shrink-0">{t('schedule.run.byCheck')}</span> : null}
      {run.error ? <span className="min-w-0 truncate" title={run.check?.stdout || run.error}>{run.error}</span> : null}
    </>
  )
  const className = 'flex min-h-9 min-w-0 items-center gap-2 rounded px-1 text-xs text-ink-faint'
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

import '../../styles/automations.css'
import { ArrowUpRight, Bell, BellOff, CalendarClock, Clock3, ListChecks, Pencil, Play, Power, ShieldAlert, Sparkles, Timer } from 'lucide-react'
import { useState } from 'react'
import { conversationPath, type ProjectDto, type ScheduledRunDto, type ScheduledTaskDto } from '@sillage/protocol'
import { catalogModel, useAgentModels } from '../../lib/agents'
import { formatDayTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { automationPath, movedModel, runFailed, useAutomationBack, useTaskRuns, useUpdateSchedule } from '../../lib/schedules'
import { AgentIcon } from '../AgentIcon'
import { ProjectPanelRow } from '../panel/ProjectPanelRow'
import { BarPiece, Button, ClampedBlock, ListCard, ListCards, ListRow, MoreLine, NothingHere, Page, PageBar, PageBody, PageNotice, RowBelow, RowCause, Switch, Tag, Tooltip, type BarKey } from '../ui'
import { RUN_WORDS, runLength, runReason, taskCadence } from './run-words'
import { TaskMenu, canSwitch, useTaskMute } from './TaskMenu'
import { TaskWindows, type TaskWindow } from './TaskWindows'
import { useTaskActs } from './use-task-acts'

/**
 * A scheduled task on its page: what it is set to, what it asks, and how every run went. What it
 * waits for is said before all, with the way to give it.
 */
export function DeskTaskPage({ task, project, onEdit, onRemoved }: {
  task: ScheduledTaskDto
  /** Null for a personal one. */
  project: ProjectDto | null
  onEdit: () => void
  onRemoved: () => void
}) {
  const t = useTranslate()
  const back = useAutomationBack()
  const acts = useTaskActs()
  const mute = useTaskMute(task)
  const [over, setOver] = useState<TaskWindow>(null)
  const { check } = task
  const on = acts.on(task)
  const running = acts.running(task)
  const refused = acts.refused(task)
  const review = () => setOver({ window: 'review', task })
  const asks = { edit: onEdit, review, remove: () => setOver({ window: 'remove', task }) }

  const keys: BarKey[] = [
    { id: 'edit', icon: <Pencil size={18} />, label: t('schedule.action.edit'), onSelect: onEdit, data: { 'data-edit-task': '' } },
    ...(mute ? [{
      id: 'mute', icon: mute.muted ? <BellOff size={18} className="text-caution" /> : <Bell size={18} />, label: t(mute.muted ? 'notifications.mute.restore' : 'notifications.mute.silence'),
      pressed: mute.muted, busy: mute.busy, onSelect: mute.toggle, data: { 'data-notification-mute': mute.muted ? 'muted' : 'on' },
    }] : []),
  ]
  const view = (
    <Page className={project ? 'flex-1' : undefined} data-schedule={task.name}>
      <PageBar back={{ to: back, label: t('automation.back') }} panel={Boolean(project)} mark={<AgentIcon agent={task.agent} size={20} />} title={task.name} belongs={project?.name ?? t('schedule.title')}
        context={<><BarPiece to={back}>{t('schedule.title')}</BarPiece>{project ? null : <BarPiece secondary>{t('automations.task.personal')}</BarPiece>}</>}
        badge={on ? undefined : <Tag>{t(canSwitch(task) ? 'schedule.state.paused' : 'schedule.state.done')}</Tag>}
        keys={keys} more={<TaskMenu task={task} acts={acts} asks={asks} kind="menu" onPage />}
        primary={{ icon: <Play size={16} />, label: t(running ? 'automations.run.running' : 'schedule.action.runNow'), disabled: running, onSelect: () => acts.run(task), data: { 'data-run-task': '' } }} />
      {check && !check.approved ? (
        <PageNotice icon={<ShieldAlert size={16} aria-hidden className="text-caution" />} action={<Button size="low" variant="secondary" onClick={review}>{t('schedule.check.review')}</Button>}>{t('automations.task.review')}</PageNotice>
      ) : null}
      {refused ? <PageNotice tone="critical">{refused}</PageNotice> : null}
      <PageBody width="manage" memory={automationPath(task)}>
        <ListCards>
          <ListCard title={t('automations.task.settings')}>
            <ListRow icon={<Power size={16} />} title={t('automations.task.active')} trailing={<Switch label={t('automations.task.active')} checked={on} disabled={!canSwitch(task)} onCheckedChange={() => acts.toggle(task)} />} />
            <ListRow icon={<Clock3 size={16} />} title={t('schedule.fact.cadence')} value={taskCadence(task)} />
            <ListRow icon={<CalendarClock size={16} />} title={t('automations.task.next')} value={!canSwitch(task) ? t('automations.task.next.done') : !on ? t('automations.task.next.paused') : task.nextRunAt ? formatDayTime(task.nextRunAt) : t('automations.next.none')} />
            <ModelLine task={task} />
            {check ? <ListRow icon={<ListChecks size={16} />} title={t('automations.task.check')} tag={check.approved ? undefined : <Tag tone="caution">{t('automations.task.check.pending')}</Tag>} value={t('automations.task.check.value', { seconds: check.timeoutSeconds })} /> : null}
            <ListRow icon={<Timer size={16} />} title={t('automations.task.limit')} hint={t(task.overlapPolicy === 'skip' ? 'automations.task.limit.skip' : 'automations.task.limit.wait')} value={t('automations.task.limit.value', { minutes: task.maxDurationMinutes })} />
          </ListCard>
          <ListCard title={t('automations.task.prompt')} content="bare">
            <ClampedBlock max="15rem" title={task.name} className="task-prompt">{task.prompt}</ClampedBlock>
          </ListCard>
          <Runs task={task} />
        </ListCards>
      </PageBody>
      <TaskWindows over={over} onClose={() => setOver(null)} onRemoved={onRemoved} />
    </Page>
  )
  return project ? <ProjectPanelRow projectId={project.id}>{view}</ProjectPanelRow> : view
}

/** The model it asks for. An alias may come to mean another one without anybody choosing it: it says so, and can hold on to the former. */
function ModelLine({ task }: { task: ScheduledTaskDto }) {
  const t = useTranslate()
  const update = useUpdateSchedule()
  // Its name, when some screen already read the catalogue: reading it starts the CLI, too much for a word.
  const { data: catalog } = useAgentModels(task.agent, false)
  const { model } = task.config
  const moved = movedModel(task)
  return (
    <ListRow icon={<Sparkles size={16} />} title={t('automations.task.model')} value={model ? catalogModel(catalog?.models, model)?.displayName ?? model : t('automations.task.model.default')}
      below={moved || update.error ? <>
        {moved ? (
          <RowCause action={<Button size="low" variant="secondary" busy={update.isPending} data-keep-model="" onClick={() => update.mutate({ id: task.id, config: { ...task.config, model: moved.previous } as ScheduledTaskDto['config'] })}>{t('automations.task.model.keep', { previous: moved.previous })}</Button>}>
            <span data-model-alias-banner={moved.alias}>{t('automations.task.model.moved', { alias: moved.alias, model: moved.model, previous: moved.previous })}</span>
          </RowCause>
        ) : null}
        {update.error ? <RowCause live tone="critical">{update.error.message}</RowCause> : null}
      </> : undefined} />
  )
}

function Runs({ task }: { task: ScheduledTaskDto }) {
  const t = useTranslate()
  const { runs, total, more, loading, error, showMore } = useTaskRuns(task)
  return (
    <ListCard oneStop title={t('automations.task.runs')} count={total > 0 ? total : undefined}
      foot={<>
        {error ? <RowBelow><RowCause live tone="critical">{t('automations.task.runs.failed')}</RowCause></RowBelow> : null}
        {more ? <MoreLine busy={loading} onClick={showMore}>{t('automations.task.runs.more')}</MoreLine> : null}
      </>}>
      {runs.length === 0 ? <NothingHere>{t('automations.task.runs.none')}</NothingHere> : runs.map((run) => <RunLine key={run.id} run={run} projectId={task.projectId} />)}
    </ListCard>
  )
}

/** Longer than this, a reason has its own line rather than the end of its run's. */
const SHORT_REASON = 56

function RunLine({ run, projectId }: { run: ScheduledRunDto; projectId: string | null }) {
  const t = useTranslate()
  const reason = runReason(run)
  const short = reason !== null && reason.length <= SHORT_REASON
  const length = runLength(run)
  const moved = run.modelAliasMoved
  const tone = run.status === 'timed_out' ? 'caution' : runFailed(run) ? 'critical' : 'info'
  const outcome = <span className="run-outcome truncate" data-run={run.status}>{short ? reason : t(RUN_WORDS[run.status])}</span>
  // What its check wrote, when that is more than the reason it was skipped for.
  const written = run.check?.stdout.trim()
  return (
    <ListRow icon={<span className="run-dot" data-run={run.status} />} to={run.conversationId ? conversationPath({ projectId, id: run.conversationId }) : undefined} data-run-line={run.status}
      title={<span className="truncate font-normal tabular-nums">{formatDayTime(run.startedAt)}</span>}
      tag={run.trigger === 'manual' ? <Tag>{t('automations.run.byHand')}</Tag> : undefined}
      trailing={<>
        {short || (written && written !== reason)
          ? <Tooltip label={<><p>{t(RUN_WORDS[run.status])}</p>{written && written !== reason ? <p className="max-w-80 whitespace-pre-wrap text-ink-faint">{written}</p> : null}</>}>{outcome}</Tooltip>
          : outcome}
        <span className="run-length">{length}</span>
        <ArrowUpRight size={14} aria-hidden className={run.conversationId ? 'shrink-0 text-ink-faint' : 'invisible shrink-0'} />
      </>}
      below={(reason && !short) || moved ? <>
        {reason && !short ? <RowCause tone={tone}>{reason}</RowCause> : null}
        {moved ? <RowCause><span data-model-alias-moved={moved.alias}>{t('automations.task.model.moved', { alias: moved.alias, model: moved.model, previous: moved.previous })}</span></RowCause> : null}
      </> : undefined} />
  )
}

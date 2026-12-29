import { BellOff, CircleX, Ellipsis, Play, SlidersHorizontal, Webhook } from 'lucide-react'
import { Link } from 'react-router-dom'
import { conversationPath, type ScheduledRunDto, type ScheduledTaskDto } from '@sillage/protocol'
import { formatDayTime, relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useIsMuted } from '../../lib/notifications'
import { automationPath, lastActualRun, movedModel, recentScheduleRuns, runFailed, runUnderWay, useAutomationOrigin } from '../../lib/schedules'
import { AgentIcon } from '../AgentIcon'
import { DataTable, IconButton, IconLink, Menu, RowCause, Switch, TableName, Tag, Tooltip, type TableColumn } from '../ui'
import { RUN_WORDS, runLength, taskCadence } from './run-words'
import { TaskMenu, canSwitch, type TaskAsks } from './TaskMenu'
import type { TaskActs } from './use-task-acts'

/** The play or settings key, the switch of 32 px, « Plus »: the glyph of the last one ends the line. */
const KEYS = 'calc(2 * var(--sg-control-low) + 3rem + (1rem - var(--sg-control-low)) / 2)'

/**
 * Automations compared line by line: what each one is and when it starts, how its last five runs
 * went, the last, the next. A failure is said in words, with its date, at every width.
 */
export function TaskTable({ label, tasks, acts, asks, head = true }: {
  label: string
  tasks: ScheduledTaskDto[]
  acts: TaskActs
  asks: TaskAsks
  /** Only over the first of several groups. */
  head?: boolean
}) {
  const t = useTranslate()
  const isMuted = useIsMuted()
  const origin = useAutomationOrigin()
  const columns: TableColumn<ScheduledTaskDto>[] = [
    { id: 'agent', label: t('automations.columns.agent'), silent: true, width: '1rem', cell: (task) => <AgentIcon agent={task.agent} size={16} /> },
    {
      id: 'name', label: t('automations.columns.name'), width: 'minmax(0, 1fr)',
      cell: (task) => {
        const last = lastActualRun(task)
        return (
          <TableName name={task.name} tag={<TaskTags task={task} />} detail={<>
            <span className="task-when" data-failed={runFailed(last) ? '' : undefined}>
              {task.webhook ? <Webhook size={12} aria-hidden /> : null}
              <span className="truncate">{taskCadence(task)}</span>
              {isMuted({ type: 'schedule', id: task.id }) ? <Tooltip label={t('automations.muted')}><span role="img" aria-label={t('automations.muted')} data-above="" className="shrink-0"><BellOff size={12} className="text-caution" /></span></Tooltip> : null}
            </span>
            {last && runFailed(last) ? <span aria-hidden className="task-short truncate text-critical">{t('automations.failedAt', { when: relativeDate(last.startedAt) })}</span> : null}
          </>} />
        )
      },
    },
    { id: 'runs', label: t('automations.columns.runs'), width: '6.5rem', from: 760, cell: (task) => <LatestRuns task={task} /> },
    { id: 'last', label: t('automations.columns.last'), width: '7rem', from: 520, figures: true, cell: (task) => <LastRun task={task} /> },
    { id: 'next', label: t('automations.columns.next'), width: '9.25rem', from: 760, figures: true, cell: (task) => <NextRun task={task} on={acts.on(task)} /> },
    {
      id: 'keys', label: t('automations.columns.keys'), silent: true, align: 'end', width: KEYS,
      cell: (task) => {
        const on = acts.on(task)
        const running = acts.running(task)
        return <>
          {task.webhook
            ? <IconLink size="sm" to={automationPath(task)} state={origin} label={t('automation.action.configure')}><SlidersHorizontal size={16} /></IconLink>
            : <RunKey running={running} onRun={() => acts.run(task)} />}
          <Switch label={t(on ? 'schedule.action.pause' : 'schedule.action.resume')} checked={on} disabled={!canSwitch(task)} onCheckedChange={() => acts.toggle(task)} />
          <Menu trigger={<IconButton size="sm" label={t('actions.more')}><Ellipsis size={16} /></IconButton>}><TaskMenu task={task} acts={acts} asks={asks} kind="menu" /></Menu>
        </>
      },
    },
  ]
  return (
    <DataTable tall label={label} className="task-table" columns={columns} rows={tasks} rowKey={(task) => task.id} name="name" head={head}
      line={(task) => ({
        to: automationPath(task),
        state: origin,
        menu: <TaskMenu task={task} acts={acts} asks={asks} kind="context" />,
        data: { 'data-schedule': task.name },
      })}
      below={(task) => {
        const refused = acts.refused(task)
        return refused ? <RowCause live tone="critical">{refused}</RowCause> : null
      }} />
  )
}

/** It keeps its place, and the focus, while a run is under way: a second one would be refused. */
function RunKey({ running, onRun }: { running: boolean; onRun: () => void }) {
  const t = useTranslate()
  return (
    <IconButton size="sm" label={t(running ? 'automations.run.running' : 'schedule.action.runNow')} data-run-task="" aria-disabled={running || undefined}
      className={running ? 'opacity-45' : undefined} onClick={running ? undefined : onRun}><Play size={16} /></IconButton>
  )
}

/** What an automation waits for from whoever reads the list, or what changed under it. */
function TaskTags({ task }: { task: ScheduledTaskDto }) {
  const t = useTranslate()
  const moved = movedModel(task)
  return <>
    {task.check && !task.webhook && !task.check.approved ? <Tag tone="caution">{t('automations.tag.review')}</Tag> : null}
    {task.webhook?.trippedAt ? <Tag tone="caution">{t('automations.tag.tripped')}</Tag> : null}
    {moved ? <Tag tone="caution">{t('automations.tag.moved')}</Tag> : null}
  </>
}

/** Its last five runs, the oldest first as one reads: each opens its session, or the page that says why it has none. */
function LatestRuns({ task }: { task: ScheduledTaskDto }) {
  const runs = recentScheduleRuns(task.runs, 5)
  return (
    <span className="task-runs">
      {Array.from({ length: 5 - runs.length }, (_, index) => <i key={index} aria-hidden />)}
      {runs.map((run) => <RunSquare key={run.id} run={run} task={task} />)}
    </span>
  )
}

function RunSquare({ run, task }: { run: ScheduledRunDto; task: ScheduledTaskDto }) {
  const t = useTranslate()
  const origin = useAutomationOrigin()
  const words = t(RUN_WORDS[run.status])
  const when = [formatDayTime(run.startedAt), runLength(run)].filter(Boolean).join(', ')
  return (
    <Tooltip label={<><p>{words}</p><p className="text-ink-faint tabular-nums">{when}</p></>}>
      <Link to={run.conversationId ? conversationPath({ projectId: task.projectId, id: run.conversationId }) : automationPath(task)} state={run.conversationId ? undefined : origin}
        aria-label={`${words}, ${when}`} data-run={run.status} data-above="" />
    </Tooltip>
  )
}

function LastRun({ task }: { task: ScheduledTaskDto }) {
  const t = useTranslate()
  const last = lastActualRun(task)
  if (last && runUnderWay(last)) return <span className="truncate text-ink-soft">{t(RUN_WORDS[last.status])}</span>
  if (last && runFailed(last)) return (
    <span className="grid min-w-0">
      <span className="flex items-center gap-1.5 text-critical"><CircleX size={14} aria-hidden /><span className="truncate">{t(RUN_WORDS[last.status])}</span></span>
      <span className="truncate">{relativeDate(last.startedAt)}</span>
    </span>
  )
  // A call has no time of its own to be remembered by: its run has.
  const at = task.lastRunAt ?? last?.startedAt
  return <span className="truncate">{at ? relativeDate(at) : t('automations.last.never')}</span>
}

function NextRun({ task, on }: { task: ScheduledTaskDto; on: boolean }) {
  const t = useTranslate()
  if (!canSwitch(task)) return <span className="truncate text-ink-faint">{t('schedule.state.done')}</span>
  if (!on) return <span className="truncate text-ink-faint">{t('schedule.state.paused')}</span>
  return <span className="truncate">{task.webhook ? t('automations.next.call') : task.nextRunAt ? formatDayTime(task.nextRunAt) : t('automations.next.none')}</span>
}

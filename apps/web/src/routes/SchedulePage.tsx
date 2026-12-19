import { ArrowLeft, CalendarClock, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { ProjectDto, ScheduledTaskDto } from '@sillage/protocol'
import { MobileNavigationButton } from '../components/MobileNavigation'
import { ProjectMark } from '../components/ProjectMark'
import { NewInProjectItems } from '../components/schedule/NewInProjectItems'
import { ScheduleDialog } from '../components/schedule/ScheduleDialog'
import { TaskCard } from '../components/schedule/TaskCard'
import { Badge, Banner, Button, EmptyState, InfoHint, Menu, Select, buttonClass, cx } from '../components/ui'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'
import { tasksByProject, useAutomationPaths, useSchedules } from '../lib/schedules'

/** The filter's value for every project: Radix refuses an empty one. */
const ALL = 'all'

/** The form, open to create a task in a project or to edit one. */
type Editing = { project: ProjectDto; task?: ScheduledTaskDto }

/**
 * Automations, at two addresses. Inside a project (`/p/:projectId/schedules`) the page lists that
 * project's, beside its column: tasks work in a repository with its instructions and memory, so
 * that is where one makes them. The Automations space (`/automations`) lists every project's,
 * grouped by project and filtered by `?project=`, so finding a task no longer starts with finding
 * its project.
 */
export function SchedulePage() {
  const { projectId: routeProject } = useParams()
  const t = useTranslate()
  const navigate = useNavigate()
  const paths = useAutomationPaths()
  const { data: projects } = useProjects()
  const { data: schedules, isPending, isError } = useSchedules()
  const [searchParams, setSearchParams] = useSearchParams()
  // In the Automations space the filter is part of the address: the column's project headings lead to it.
  const filter = routeProject ?? searchParams.get('project')
  const project = projects?.find((entry) => entry.id === filter)
  const all = schedules ?? []
  const tasks = filter ? all.filter((task) => task.projectId === filter) : all
  const groups = tasksByProject(all, projects ?? [])

  const [editing, setEditing] = useState<Editing | null>(null)

  // `?new` opens the form: bare inside a project (its column's add row), `?new=<project>` in the
  // Automations space (its column's add menu). It is removed without adding history, or reloading
  // or going back would reopen a form already closed.
  const requested = searchParams.get('new')
  useEffect(() => {
    if (requested === null || !projects) return
    const target = projects.find((entry) => entry.id === (routeProject ?? requested))
    if (target) setEditing({ project: target })
    setSearchParams((params) => {
      params.delete('new')
      return params
    }, { replace: true })
  }, [requested, projects, routeProject, setSearchParams])

  const setFilter = (value: string) => setSearchParams((params) => {
    if (value === ALL) params.delete('project')
    else params.set('project', value)
    return params
  }, { replace: true })

  // A task is made in a project: archived ones run nothing until they come back.
  const creatable = (projects ?? []).filter((entry) => entry.archivedAt === null)
  // On phones the action keeps its icon only, as on a webhook's page: the filter needs the width.
  const newLabel = <span className="hidden sm:inline">{t('schedule.new')}</span>
  const newButton = project || routeProject ? (
    <Button size="sm" icon={<Plus size={15} />} aria-label={t('schedule.new')} disabled={!project} onClick={() => project && setEditing({ project })}>
      {newLabel}
    </Button>
  ) : (
    <Menu scrollable trigger={<Button size="sm" icon={<Plus size={15} />} aria-label={t('schedule.new')} disabled={creatable.length === 0}>{newLabel}</Button>}>
      <NewInProjectItems projects={creatable} onSelect={(chosen) => setEditing({ project: chosen })} />
    </Menu>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header
        className={cx(
          'flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-3 md:px-6',
        )}
      >
        <MobileNavigationButton />
        <CalendarClock size={19} className="shrink-0 text-ink-faint" />
        <div className="min-w-0">
          <h1 className="text-base font-semibold">{t('schedule.title')}</h1>
          {routeProject && project ? <p className="truncate text-xs text-ink-faint">{project.name}</p> : null}
        </div>
        {tasks.length > 0 ? <Badge>{tasks.length}</Badge> : null}
        <InfoHint label={t('common.about', { name: t('schedule.title') })}>{t('schedule.description')}</InfoHint>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {routeProject ? (
            <Link to="/automations" className={buttonClass({ variant: 'ghost', size: 'sm' })} data-all-automations>
              {t('schedule.all')}
            </Link>
          ) : groups.length > 1 || filter ? (
            <Select
              className="w-40 max-w-full sm:w-48"
              value={filter ?? ALL}
              onChange={setFilter}
              options={[
                { value: ALL, label: t('schedule.filter.all') },
                // The filtered project stays listed once its last task is gone, or the choice would read blank.
                ...(project && !groups.some((group) => group.project.id === project.id) ? [project] : [])
                  .concat(groups.map((group) => group.project))
                  .map((entry) => ({ value: entry.id, label: entry.name, icon: <ProjectMark project={entry} size={16} /> })),
              ]}
            />
          ) : null}
          {newButton}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          {isError ? <Banner>{t('schedule.loadError')}</Banner> : null}
          {isPending ? (
            <p role="status" className="text-sm text-ink-faint">{t('schedule.loading')}</p>
          ) : tasks.length === 0 ? (
            <EmptyState
              icon={<CalendarClock size={22} />}
              title={t(filter ? 'schedule.empty' : 'schedule.emptyAll')}
              description={t('schedule.emptyHint')}
            />
          ) : filter ? (
            <ul className="flex flex-col gap-3">
              {tasks.map((task) => (
                <TaskCard key={task.id} task={task} onEdit={() => project && setEditing({ project, task })} />
              ))}
            </ul>
          ) : (
            groups.map((group) => (
              <section key={group.project.id} aria-labelledby={`automations-${group.project.id}`} className="flex flex-col gap-3" data-automation-group={group.project.name}>
                <h2 id={`automations-${group.project.id}`} className="flex min-w-0 items-center gap-2 pt-1 text-sm font-semibold text-ink-soft">
                  <ProjectMark project={group.project} size={18} />
                  <Link to={`?project=${group.project.id}`} className="min-w-0 truncate hover:text-ink hover:underline">{group.project.name}</Link>
                  <span className="text-xs font-normal tabular-nums text-ink-faint">{group.tasks.length}</span>
                </h2>
                <ul className="flex flex-col gap-3">
                  {group.tasks.map((task) => (
                    <TaskCard key={task.id} task={task} onEdit={() => setEditing({ project: group.project, task })} />
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>

      {editing ? (
        <ScheduleDialog
          // The key remounts the form between tasks: fields are initial state,
          // not a live reflection of the task.
          key={editing.task?.id ?? `new:${editing.project.id}`}
          project={editing.project}
          task={editing.task}
          onClose={() => setEditing(null)}
          // Webhook automation configuration uses a real call: its dedicated page expects one.
          onCreated={(created) => navigate(paths.task(created.id))}
        />
      ) : null}
    </div>
  )
}

/**
 * A scheduled task on a page of its own, where its notifications, the palette and the Automations
 * column lead. A webhook automation has its configuration page at the same address instead.
 */
export function ScheduleTaskPage({ task }: { task: ScheduledTaskDto }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const paths = useAutomationPaths()
  const { data: projects } = useProjects()
  const project = projects?.find((entry) => entry.id === task.projectId)
  const [editing, setEditing] = useState(false)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-3 sm:gap-3 md:px-6">
        <MobileNavigationButton />
        <Link to={paths.list} className="grid size-9 shrink-0 place-items-center rounded-md text-ink-faint hover:bg-surface-high hover:text-ink" aria-label={t('automation.back')} title={t('automation.back')}>
          <ArrowLeft size={17} />
        </Link>
        <CalendarClock size={19} className="hidden shrink-0 text-ink-faint sm:block" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold">{t('schedule.title')}</h1>
          {project ? <p className="truncate text-xs text-ink-faint">{project.name}</p> : null}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <ul className="mx-auto flex max-w-3xl flex-col gap-3">
          <TaskCard task={task} historyOpen onEdit={() => setEditing(true)} onDeleted={() => navigate(paths.list, { replace: true })} />
        </ul>
      </div>
      {editing && project ? (
        <ScheduleDialog key={task.id} project={project} task={task} onClose={() => setEditing(false)} />
      ) : null}
    </div>
  )
}

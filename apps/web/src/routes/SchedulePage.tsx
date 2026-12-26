import { ArrowLeft, CalendarClock, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { ProjectDto, ScheduledTaskDto } from '@sillage/protocol'
import { WatchList } from '../components/pull-requests/WatchList'
import { useFeature } from '../lib/features'
import { MobileNavigationButton } from '../components/MobileNavigation'
import { AutomationGroupMark } from '../components/schedule/AutomationGroupMark'
import { NewAutomationItems } from '../components/schedule/NewAutomationItems'
import { ScheduleDialog } from '../components/schedule/ScheduleDialog'
import { TaskCard } from '../components/schedule/TaskCard'
import { Badge, Banner, Button, EmptyState, InfoHint, Menu, Select, Tabs, buttonClass, cx } from '../components/ui'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'
import { PERSONAL_TASKS, inAutomationFilter, tasksByProject, useAutomationPaths, useSchedules } from '../lib/schedules'
import { useUnreadableNotice } from '../lib/unreadable'

/** The filter's value for every project: Radix refuses an empty one. */
const ALL = 'all'

/** The form, open to create a task in a project (or a personal one, `project` null) or to edit one. */
type Editing = { project: ProjectDto | null; task?: ScheduledTaskDto }

/**
 * Automations, at two addresses. Inside a project (`/p/:projectId/schedules`) the page lists that
 * project's, beside its column: tasks work in a repository with its instructions and memory, so
 * that is where one makes them. The Automations space (`/automations`) lists the personal ones and
 * every project's, grouped and filtered by `?project=` (a project's ID, or `personal`), so finding a
 * task no longer starts with finding its project. Personal tasks belong to no project: only their
 * creator sees them, and each runs in its own folder.
 */
export function SchedulePage() {
  const { projectId: routeProject } = useParams()
  const t = useTranslate()
  const navigate = useNavigate()
  const paths = useAutomationPaths()
  const { data: projects } = useProjects()
  const { data: schedules, isPending, isError } = useSchedules()
  const unreadable = useUnreadableNotice('schedules')
  const [searchParams, setSearchParams] = useSearchParams()
  // In the Automations space the filter is part of the address: the column's project headings lead to it.
  const filter = routeProject ?? searchParams.get('project')
  const personal = filter === PERSONAL_TASKS
  const project = projects?.find((entry) => entry.id === filter)
  const all = schedules ?? []
  const tasks = all.filter((task) => inAutomationFilter(task, filter))
  const groups = tasksByProject(all, projects ?? [])
  // A task's form needs its project; until the list arrives, a project task has none to open.
  const editTask = (task: ScheduledTaskDto) => {
    const owner = task.projectId ? projects?.find((entry) => entry.id === task.projectId) : null
    if (owner !== undefined) setEditing({ project: owner, task })
  }

  const [editing, setEditing] = useState<Editing | null>(null)

  // `?new` opens the form: bare inside a project (its column's add row), `?new=<project>` or
  // `?new=personal` in the Automations space (its column's add menu). It is removed without adding
  // history, or reloading or going back would reopen a form already closed.
  const requested = searchParams.get('new')
  useEffect(() => {
    if (requested === null || !projects) return
    const target = !routeProject && requested === PERSONAL_TASKS ? null : projects.find((entry) => entry.id === (routeProject ?? requested))
    if (target !== undefined) setEditing({ project: target })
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

  // Archived projects run nothing until they come back: no new task goes there.
  const creatable = (projects ?? []).filter((entry) => entry.archivedAt === null)
  // On phones the action keeps its icon only, as on a webhook's page: the filter needs the width.
  const newLabel = <span className="hidden sm:inline">{t('schedule.new')}</span>
  // Filtered on a project or on the personal tasks, the button makes one there; otherwise it asks where.
  const newButton = project || routeProject || personal ? (
    <Button size="sm" icon={<Plus size={15} />} aria-label={t('schedule.new')} disabled={!project && !personal} onClick={() => setEditing({ project: project ?? null })}>
      {newLabel}
    </Button>
  ) : (
    <Menu scrollable trigger={<Button size="sm" icon={<Plus size={15} />} aria-label={t('schedule.new')}>{newLabel}</Button>}>
      <NewAutomationItems projects={creatable} onSelect={(chosen) => setEditing({ project: chosen })} />
    </Menu>
  )
  // The filtered group stays listed once its last task is gone, or the choice would read blank.
  const filterGroups = filter && !groups.some((group) => group.key === filter) && (project || personal)
    ? [{ key: filter, project: project ?? null }, ...groups]
    : groups

  const enableWatches = useFeature('pullRequestWatch')
  const enableTasks = useFeature('schedules')
  const pulls = enableWatches && (!enableTasks || searchParams.get('tab') === 'pulls')
  const content = pulls ? <WatchList projectId={personal ? undefined : filter ?? undefined} /> : <>
    {isError ? <Banner>{t('schedule.loadError')}</Banner> : null}
    {isPending ? (
      <p role="status" className="text-sm text-ink-faint">{t('schedule.loading')}</p>
    ) : tasks.length === 0 ? (
      <EmptyState
        icon={<CalendarClock size={22} />}
        title={unreadable ?? t(personal ? 'schedule.emptyPersonal' : filter ? 'schedule.empty' : 'schedule.emptyAll')}
        description={t('schedule.emptyHint')}
      />
    ) : filter ? (
      <ul className="flex flex-col gap-2">
        {tasks.map((task) => (
          <TaskCard key={task.id} task={task} onEdit={() => editTask(task)} />
        ))}
      </ul>
    ) : (
      groups.map((group) => {
        const name = group.project?.name ?? t('schedule.personal')
        return (
          <section key={group.key} aria-labelledby={`automations-${group.key}`} className="flex flex-col gap-3" data-automation-group={name}>
            <h2 id={`automations-${group.key}`} className="flex min-w-0 items-center gap-2 pt-1 text-sm font-semibold text-ink-soft">
              <AutomationGroupMark project={group.project} size={18} />
              <Link to={`?project=${group.key}`} className="min-w-0 truncate hover:text-ink hover:underline">{name}</Link>
              <span className="text-xs font-normal tabular-nums text-ink-faint">{group.tasks.length}</span>
            </h2>
            <ul className="flex flex-col gap-2">
              {group.tasks.map((task) => (
                <TaskCard key={task.id} task={task} onEdit={() => setEditing({ project: group.project, task })} />
              ))}
            </ul>
          </section>
        )
      })
    )}
  </>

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
        {!pulls && tasks.length > 0 ? <Badge>{tasks.length}</Badge> : null}
        <InfoHint label={t('common.about', { name: t('schedule.title') })}>{pulls ? t('pr.empty.hint') : t('schedule.description')}</InfoHint>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {routeProject ? (
            <Link to={pulls ? '/automations?tab=pulls' : '/automations'} className={buttonClass({ variant: 'ghost', size: 'sm' })} data-all-automations>
              {t('schedule.all')}
            </Link>
          ) : (pulls ? creatable.length > 1 : groups.length > 1) || filter ? (
            <Select
              className="w-40 max-w-full sm:w-48"
              value={pulls && personal ? ALL : filter ?? ALL}
              onChange={setFilter}
              options={[
                { value: ALL, label: t('schedule.filter.all') },
                ...(pulls ? creatable.map((project) => ({ project, key: project.id })) : filterGroups).map((group) => ({
                  value: group.key,
                  label: group.project?.name ?? t('schedule.personal'),
                  icon: <AutomationGroupMark project={group.project} size={16} />,
                })),
              ]}
            />
          ) : null}
          {!pulls ? newButton : null}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          {enableWatches && enableTasks ? <Tabs label={t('schedule.title')} tabs={[
            { value: 'tasks', label: t('pr.tasks') }, { value: 'pulls', label: t('pr.watches') },
          ]} value={pulls ? 'pulls' : 'tasks'} onChange={(value) => setSearchParams((params) => {
            if (value === 'pulls') {
              params.set('tab', 'pulls')
              if (personal) params.delete('project')
            } else params.delete('tab')
            return params
          })}>
            <div className="flex flex-col gap-4">{content}</div>
          </Tabs> : content}
        </div>
      </div>

      {editing ? (
        <ScheduleDialog
          // The key remounts the form between tasks: fields are initial state,
          // not a live reflection of the task.
          key={editing.task?.id ?? `new:${editing.project?.id ?? PERSONAL_TASKS}`}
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
          {project || task.projectId === null ? <p className="truncate text-xs text-ink-faint">{project?.name ?? t('schedule.personal.one')}</p> : null}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <ul className="mx-auto flex max-w-3xl flex-col gap-3">
          <TaskCard task={task} standalone onEdit={() => setEditing(true)} onDeleted={() => navigate(paths.list, { replace: true })} />
        </ul>
      </div>
      {editing && (project || task.projectId === null) ? (
        <ScheduleDialog key={task.id} project={project ?? null} task={task} onClose={() => setEditing(false)} />
      ) : null}
    </div>
  )
}

import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { ProjectDto, ScheduledTaskDto } from '@sillage/protocol'
import { useFeature } from '../../lib/features'
import { useProjects } from '../../lib/projects'
import { PERSONAL_TASKS, inAutomationFilter, tasksByProject, useAutomationPaths, useSchedules } from '../../lib/schedules'

/** The form, open to create a task in a project (or a personal one, `project` null) or to edit one. */
export type Editing = {
  project: ProjectDto | null
  task?: ScheduledTaskDto
  /** Opened from all projects: where the new one goes is the first thing it asks. */
  anywhere?: boolean
}

/**
 * The automations of a project, or of all of them, whatever the screen draws them on: which ones,
 * what the address says of them, and the form, which lives beside the page so that a window made
 * narrow changes the page and keeps what is being written.
 */
export function useSchedulePage() {
  const { projectId: routeProject } = useParams()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const paths = useAutomationPaths()
  const { data: projects } = useProjects()
  const query = useSchedules()
  const [searchParams, setSearchParams] = useSearchParams()
  const [editing, setEditing] = useState<Editing | null>(null)
  const enableWatches = useFeature('pullRequestWatch')
  const enableTasks = useFeature('schedules')

  // Across projects the filter is part of the address: links from elsewhere lead to it.
  const filter = routeProject ?? searchParams.get('project')
  const personal = filter === PERSONAL_TASKS
  const project = projects?.find((entry) => entry.id === filter)
  const all = query.data ?? []
  const tasks = all.filter((task) => inAutomationFilter(task, filter))
  const groups = tasksByProject(all, projects ?? [])
  // Archived projects run nothing until they come back: no new task goes there.
  const creatable = (projects ?? []).filter((entry) => entry.archivedAt === null)
  // The filtered group stays listed once its last task is gone, or the choice would read blank.
  const filterGroups = filter && !groups.some((group) => group.key === filter) && (project || personal)
    ? [{ key: filter, project: project ?? null }, ...groups]
    : groups
  const pulls = enableWatches && (!enableTasks || searchParams.get('tab') === 'pulls')

  // `?new` opens the form: bare inside a project, `?new=<project>` or `?new=personal` across all of
  // them. It is removed without adding history, or reloading or going back would reopen a form
  // already closed.
  const requested = searchParams.get('new')
  useEffect(() => {
    if (requested === null || !projects) return
    const target = !routeProject && requested === PERSONAL_TASKS ? null : projects.find((entry) => entry.id === (routeProject ?? requested))
    if (target !== undefined) setEditing({ project: target, anywhere: !routeProject })
    setSearchParams((params) => {
      params.delete('new')
      return params
    }, { replace: true })
  }, [requested, projects, routeProject, setSearchParams])

  return {
    query, projects, project, routeProject, personal, filter, tasks, groups, creatable, filterGroups,
    /** Null shows every project's again. */
    setFilter: (value: string | null) => setSearchParams((params) => {
      if (value === null) params.delete('project')
      else params.set('project', value)
      return params
    }, { replace: true }),
    pulls,
    /** Tasks and followed pull requests each have their tab, when the account has both. */
    tabbed: enableWatches && enableTasks,
    openTab: (value: 'tasks' | 'pulls') => setSearchParams((params) => {
      if (value === 'pulls') {
        params.set('tab', 'pulls')
        if (personal) params.delete('project')
      } else params.delete('tab')
      return params
    }),
    memory: `${pathname}?${pulls ? 'pulls' : 'tasks'}`,
    editing,
    setEditing,
    // A task's form needs its project; until the list arrives, a project task has none to open.
    editTask: (task: ScheduledTaskDto) => {
      const owner = task.projectId ? projects?.find((entry) => entry.id === task.projectId) : null
      if (owner !== undefined) setEditing({ project: owner, task })
    },
    /** Webhook automation configuration uses a real call: its dedicated page expects one. */
    opened: (task: ScheduledTaskDto) => navigate(paths.task(task.id)),
  }
}

export type SchedulePageModel = ReturnType<typeof useSchedulePage>

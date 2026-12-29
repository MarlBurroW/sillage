import { useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { ScheduledTaskDto } from '@sillage/protocol'
import { AutomationScreen } from '../components/phone/AutomationScreen'
import { DeskSchedules } from '../components/schedule/DeskSchedules'
import { DeskTaskPage } from '../components/schedule/DeskTaskPage'
import { PhoneSchedules } from '../components/schedule/PhoneSchedules'
import { ScheduleDialog } from '../components/schedule/ScheduleDialog'
import { useSchedulePage } from '../components/schedule/use-schedule-page'
import { useProjects } from '../lib/projects'
import { PERSONAL_TASKS, automationPath, useAutomationBack } from '../lib/schedules'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Automations, at two addresses. Inside a project (`/p/:projectId/schedules`) the page lists that
 * project's, beside its column: tasks work in a repository with its instructions and memory, so
 * that is where one makes them. `/automations` lists the personal ones and every project's, grouped
 * and filtered by `?project=` (a project's ID, or `personal`), so finding a task does not start with
 * finding its project. Personal tasks belong to no project: only their creator sees them, and each
 * runs in its own folder.
 */
export function SchedulePage() {
  const page = useSchedulePage()
  const phone = usePhoneLayout()
  const { editing, setEditing } = page
  return (
    <>
      {phone ? <PhoneSchedules page={page} /> : <DeskSchedules page={page} />}
      {/* Beside the page rather than in it: a window made narrow changes the page, and what is being written stays. */}
      {editing ? (
        <ScheduleDialog
          // The key remounts the form between tasks: fields are initial state,
          // not a live reflection of the task.
          key={editing.task?.id ?? `new:${editing.project?.id ?? PERSONAL_TASKS}`}
          project={editing.project}
          task={editing.task}
          places={editing.anywhere ? page.creatable : undefined}
          onClose={() => setEditing(null)}
          onCreated={page.opened}
        />
      ) : null}
    </>
  )
}

/**
 * A scheduled task on a page of its own, where its line, its notifications and the palette lead. A
 * webhook automation has its configuration page at the same address instead.
 */
export function ScheduleTaskPage({ task }: { task: ScheduledTaskDto }) {
  const navigate = useNavigate()
  const back = useAutomationBack()
  const { projectId } = useParams()
  const { data: projects } = useProjects()
  const project = projects?.find((entry) => entry.id === task.projectId) ?? null
  const [editing, setEditing] = useState(false)
  const phone = usePhoneLayout()
  const { state } = useLocation()
  // One place for each on larger screens: a project's task is in its project, wherever it was opened from.
  if (!phone && !projectId && task.projectId) return <Navigate replace to={automationPath(task)} state={state} />
  const leave = () => navigate(back, { replace: true })
  const edit = () => setEditing(true)
  return (
    <>
      {phone ? <AutomationScreen task={task} project={project} onEdit={edit} onDeleted={leave} /> : <DeskTaskPage task={task} project={project} onEdit={edit} onRemoved={leave} />}
      {editing && (project || task.projectId === null) ? <ScheduleDialog key={task.id} project={project} task={task} onClose={() => setEditing(false)} /> : null}
    </>
  )
}

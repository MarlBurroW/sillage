import type { ProjectDto } from '@sillage/protocol'
import { useLocation } from 'react-router-dom'
import { PROJECTS_PATH, sessionsPath } from '../../lib/back-target'
import { projectOfSpace, routeSpace } from '../../lib/nav-space'
import { useNavModel } from '../nav/nav-model'

/** The project one is in: that of the page, else the last one opened, else the first. */
export function useCurrentProject(): ProjectDto | undefined {
  const { projects, visits } = useNavModel()
  const space = routeSpace(useLocation().pathname)
  const wanted = [space ? projectOfSpace(space) : null, ...visits.map((visit) => visit.projectId)]
  for (const id of wanted) {
    const found = id ? projects?.find((project) => project.id === id) : undefined
    if (found) return found
  }
  return projects?.[0]
}

/** Its id and the page of its sessions; without any project, the page that makes one. */
export function useCurrentProjectPath(): { id: string | null; sessions: string } {
  const project = useCurrentProject()
  return { id: project?.id ?? null, sessions: project ? sessionsPath(project.id) : PROJECTS_PATH }
}

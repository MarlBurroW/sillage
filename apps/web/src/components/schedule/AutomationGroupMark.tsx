import type { ProjectDto } from '@sillage/protocol'
import { UserRound } from 'lucide-react'
import type { CSSProperties } from 'react'
import { ProjectMark } from '../ProjectMark'

/**
 * The face of an Automations group: its project's mark, or for personal tasks a neutral mark of the
 * same shape, so the headings, the filter and the creation menu line up.
 */
export function AutomationGroupMark({ project, size }: { project: ProjectDto | null; size: number }) {
  if (project) return <ProjectMark project={project} size={size} />
  const box = { '--mark-size': `${size}px`, '--mark': 'var(--sg-ink-soft)' } as CSSProperties
  return <span aria-hidden style={box} className="nav-project-mark"><UserRound size={Math.round(size * 0.62)} /></span>
}

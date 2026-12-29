import type { ProjectDto } from '@sillage/protocol'
import { Logo } from '../Logo'
import { ProjectMark } from '../ProjectMark'

/** Who speaks: a project's message wears the project's mark, as in the rail; Sillage's own, its logo. */
export function SpeakerMark({ project, size }: { project: ProjectDto | undefined; size: number }) {
  if (project) return <ProjectMark project={project} size={size} className="shrink-0" />
  return (
    <span aria-hidden="true" className="grid shrink-0 place-items-center bg-accent-wash text-accent" style={{ width: size, height: size, borderRadius: '22%' }}>
      <Logo size={Math.round(size * 0.62)} />
    </span>
  )
}

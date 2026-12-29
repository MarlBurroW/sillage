import { conversationPath, type ProjectDto } from '@sillage/protocol'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ProjectMark } from '../ProjectMark'

const LINK = 'relative z-1 truncate rounded-xs hover:text-ink hover:underline'

/** Where something comes from: its project, and under it the session that started it, both links. */
export function Whereabouts({ project, projectId, name, source, conversationId }: {
  project: ProjectDto | undefined
  projectId: string | null
  name: string | null
  /** The session's title, or what stands for it where there is none. */
  source?: ReactNode
  conversationId?: string | null
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {project ? <ProjectMark project={project} size={16} /> : null}
      <span className="flex min-w-0 flex-col">
        {projectId ? <Link to={`/p/${projectId}`} className={`${LINK} text-13`}>{name}</Link> : null}
        {source ? conversationId
          ? <Link to={conversationPath({ projectId, id: conversationId })} className={`${LINK} text-ink-faint`}>{source}</Link>
          : <span className="truncate text-ink-faint">{source}</span> : null}
      </span>
    </span>
  )
}

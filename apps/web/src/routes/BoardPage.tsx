import { useParams } from 'react-router-dom'
import { DeskBoard } from '../components/board/DeskBoard'
import { PhoneBoard } from '../components/board/PhoneBoard'
import { useOpenCard } from '../components/board/use-board'
import { PageLoading, PageNotFound } from '../components/PageLoading'
import { ProjectPanelRow } from '../components/panel/ProjectPanelRow'
import { CardRefContext } from '../lib/card-refs'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'
import { usePhoneLayout } from '../lib/viewport'

/** A project's board. What it is made of is in `use-board.ts`, whichever of the two draws it. */
export function BoardPage() {
  const { projectId } = useParams()
  return projectId ? <Board key={projectId} projectId={projectId} /> : null
}

/**
 * The panel stands around both boards, not in each: a tablet that splits its screen goes from one to
 * the other, and the file being edited keeps its caret, its undo history and its place.
 */
function Board({ projectId }: { projectId: string }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const projects = useProjects()
  const { openCard, showCard } = useOpenCard(projectId)
  if (projects.isPending) return <PageLoading label={t('board.loading')} />
  if (projects.data && !projects.data.some(({ id }) => id === projectId)) return <PageNotFound title={t('project.notFound')} />
  return (
    // A phone shows the card on a page of its own, over its board.
    <CardRefContext.Provider value={phone ? null : projectId}>
      <ProjectPanelRow projectId={projectId} cardId={phone ? null : openCard?.id} onSelectCard={phone ? undefined : showCard}>
        {phone ? <div className="relative h-full min-w-0 flex-1 overflow-clip"><PhoneBoard projectId={projectId} /></div> : <DeskBoard projectId={projectId} />}
      </ProjectPanelRow>
    </CardRefContext.Provider>
  )
}

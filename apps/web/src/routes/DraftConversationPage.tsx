import { useParams } from 'react-router-dom'
import { PageLoadError, PageLoading, PageNotFound } from '../components/PageLoading'
import { useSlide } from '../components/start/use-slide'
import { useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import { DeskDraft } from './draft/DeskDraft'
import { PhoneDraft } from './draft/PhoneDraft'
import { useDraft } from './draft/use-draft'

/** A conversation not yet created, in a project or without one. */
export function DraftConversationPage() {
  const { projectId = null } = useParams()
  // One draft per project: what is chosen for one says nothing of the next.
  return <DraftPage key={projectId ?? 'personal'} projectId={projectId} />
}

function DraftPage({ projectId }: { projectId: string | null }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const slide = useSlide()
  const draft = useDraft({ projectId, ...(phone ? null : { leave: slide.leave, handOver: slide.handOver }) })
  if (projectId && draft.projectPending) return <PageLoading />
  if (projectId && !draft.projects) return <PageLoadError retry={() => draft.reloadProject()} />
  if (projectId && !draft.project) return <PageNotFound title={t('project.notFound')} />
  return phone ? <PhoneDraft draft={draft} /> : <DeskDraft draft={draft} slide={slide} />
}

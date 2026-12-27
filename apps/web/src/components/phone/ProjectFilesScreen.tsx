import { useParams } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { usePhoneBack } from '../../lib/phone-nav'
import { projectScope } from '../../lib/workspace-scope'
import { useNavModel } from '../nav/nav-model'
import { PageLoading, PageNotFound } from '../PageLoading'
import { ProjectMark } from '../ProjectMark'
import { FilesPage } from './FilesPage'

/** The files of a project, without opening a session first: beside the page they are in its panel. */
export function ProjectFilesScreen() {
  const t = useTranslate()
  const { projectId = '' } = useParams()
  const { projects, projectsPending } = useNavModel()
  const back = usePhoneBack()

  if (projectsPending) return <PageLoading />
  const project = projects?.find((entry) => entry.id === projectId)
  if (!project) return <PageNotFound title={t('project.notFound')} />
  return <FilesPage scope={projectScope(project.id)} detail={<span className="truncate">{project.name}</span>} mark={<ProjectMark project={project} size={26} />} back={back} />
}

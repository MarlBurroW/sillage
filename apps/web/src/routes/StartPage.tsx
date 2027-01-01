import { Ellipsis, MessageSquare, Monitor } from 'lucide-react'
import { useLayoutEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { newConversationPath, type ProjectDto } from '@sillage/protocol'
import { Logo } from '../components/Logo'
import { PageLoadError, PageLoading } from '../components/PageLoading'
import { useNavModel } from '../components/nav/nav-model'
import { setNavColumnFolded } from '../lib/sidebar'
import { ProjectMark } from '../components/ProjectMark'
import { Pills, type Pill } from '../components/start/Pills'
import { ChoicePopover } from '../components/start/QuietChoice'
import { useSlide } from '../components/start/use-slide'
import { PageBar } from '../components/ui'
import { PROJECTS_PATH } from '../lib/back-target'
import { useAllConversations } from '../lib/conversations'
import { hasDraft, moveDraft, newDraftKey } from '../lib/composer-drafts'
import { carryChoices, useDraftChoices } from '../lib/draft-choices'
import { useTranslate } from '../lib/i18n'
import { lastContext } from '../lib/last-context'
import { useProjectVisits } from '../lib/project-visits'
import { useProjects } from '../lib/projects'
import { useRailProjects } from '../lib/rail-projects'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'
import { AgentKey } from './draft/desk-parts'
import { DraftFrame, DraftStage, MoreOptions } from './draft/DeskDraft'
import { useDraft } from './draft/use-draft'

/** Where the text of this page is kept, and who answers it. */
const HOME = 'home'
/** Where the project chosen here is kept, apart from the draft: it stays for the next one. */
const PLACE = 'home:project'
/** Without a project: what no identifier can be. */
const NONE = 'none'
/** More than these are a list to search, under the last pill. */
const PILLS = 5

/**
 * Where to start from anywhere: the field of a new conversation, the projects above it. A phone has
 * its list of projects for that.
 */
export function StartPage() {
  const phone = usePhoneLayout()
  const { data: projects, isPending, refetch } = useProjects()
  const { data: conversations, isPending: reading } = useAllConversations()
  if (phone) return <OnPhone projects={projects} conversations={conversations} />
  if (isPending || reading) return <PageLoading />
  if (!projects) return <PageLoadError retry={() => refetch()} />
  // Nothing to choose from yet: the page of a first discussion, with its ways to a project.
  if (projects.length === 0) return <Navigate to={newConversationPath(null)} replace />
  return <Start projects={projects} conversations={conversations ?? []} />
}

type Conversations = NonNullable<ReturnType<typeof useAllConversations>['data']>

/** The project this page starts in: the one chosen here, else where one was at work last. */
function useStartProject(projects: ProjectDto[], conversations: Conversations) {
  const { data: user } = useCurrentUser()
  const { choices, choose } = useDraftChoices(PLACE)
  const usual = useMemo(() => {
    const last = user ? /^\/(?:p\/([\w-]+)|(discussions))/.exec(lastContext(user.id, projects, conversations) ?? '') : null
    if (last) return last[1] ?? null
    return conversations.filter((one) => !one.archivedAt).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.projectId ?? projects[0]!.id
  }, [user, projects, conversations])
  const known = (id: string | null) => id === null || projects.some((project) => project.id === id)
  const projectId = choices.project !== undefined && known(choices.project) ? choices.project : known(usual) ? usual : projects[0]!.id
  return { projectId, choose: (project: string | null) => choose({ project }) }
}

/**
 * The window made narrower, a tablet split in two: a phone has no such page, and its list of projects no
 * field. What was being written goes on in a new conversation of its project, on every screen from there.
 */
function OnPhone({ projects, conversations }: { projects: ProjectDto[] | undefined; conversations: Conversations | undefined }) {
  // Asked once: the draft is gone from here before the next page is there.
  const [writing] = useState(() => hasDraft(HOME))
  if (!writing || projects?.length === 0) return <Navigate to={PROJECTS_PATH} replace />
  if (!projects || !conversations) return <PageLoading />
  return <WrittenOn projects={projects} conversations={conversations} />
}

function WrittenOn({ projects, conversations }: { projects: ProjectDto[]; conversations: Conversations }) {
  const navigate = useNavigate()
  const { projectId } = useStartProject(projects, conversations)
  useLayoutEffect(() => {
    const to = newDraftKey(projectId)
    if (moveDraft(HOME, to)) carryChoices(HOME, to)
    navigate(newConversationPath(projectId), { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Once: the address changes under it.
  }, [])
  return null
}

function Start({ projects, conversations }: { projects: ProjectDto[]; conversations: Conversations }) {
  const t = useTranslate()
  const { projectId, choose } = useStartProject(projects, conversations)
  const slide = useSlide()
  const draft = useDraft({ projectId, place: HOME, leave: slide.leave, handOver: slide.handOver })
  const { project, simple } = draft
  const question = simple
    ? project ? t('start.question.simple', { project: project.name }) : t('start.question.simple.discussion')
    : project ? t('start.question.project', { project: project.name }) : t('start.question.discussion')

  return (
    <DraftFrame draft={draft} panel={false} bar={<PageBar mark={<Logo size={20} className="text-accent" />} context={t('start.home.context')} title={t('start.home')} />}>
      <DraftStage
        draft={draft}
        slide={slide}
        question={question}
        choices={<ProjectPills projects={projects} value={projectId} onChange={choose} />}
        lead={simple ? null : <AgentKey draft={draft} />}
        tail={draft.novice ? <MoreOptions draft={draft} /> : null}
      />
    </DraftFrame>
  )
}

/** The projects of the rail, in its order, the one chosen among them whatever happens. */
function ProjectPills({ projects, value, onChange }: { projects: ProjectDto[]; value: string | null; onChange: (projectId: string | null) => void }) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const navigate = useNavigate()
  const { remote } = useNavModel()
  const writable = remote.projects.filter(p => p.link.writable)
  const rail = useRailProjects(projects, useProjectVisits(user?.id ?? ''), null)
  const mark = (project: ProjectDto) => <ProjectMark project={project} size={18} />
  const first = projects.length <= PILLS + 1 ? projects : rail.kept.slice(0, PILLS)
  const chosen = projects.find((project) => project.id === value)
  const shown = chosen && !first.includes(chosen) ? [...first.slice(0, PILLS - 1), chosen] : first
  const pills: Pill<string>[] = [
    ...shown.map((project) => ({ value: project.id, label: project.name, mark: mark(project) })),
    { value: NONE, label: t('start.home.none'), mark: <MessageSquare size={16} /> },
  ]
  const pick = (next: string) => {
    const target = writable.find(p => p.space === next)
    if (!target) { onChange(next === NONE ? null : next); return }
    // Local drafts and their attachments stay on this machine.
    setNavColumnFolded(false)
    void navigate(target.root + '/new')
  }
  return (
    <Pills label={t('start.home.projects')} pills={pills} value={value ?? NONE} onChange={pick} data-start-projects=""
      end={shown.length === projects.length && !writable.length ? undefined : (
        <ChoicePopover label={t('start.home.more')} value={value ?? NONE} onPick={pick}
          options={[
            ...projects.map((project) => ({ value: project.id, label: project.name, icon: <ProjectMark project={project} size={16} /> })),
            ...writable.map(p => ({ value: p.space, label: t('machines.projectOn', { name: p.name, machine: p.link.name }), icon: <Monitor size={16} /> })),
          ]}
          trigger={() => <button type="button" aria-haspopup="listbox" className="start-pill" data-start-more=""><span className="start-pill-mark"><Ellipsis size={16} /></span>{t('start.home.more')}</button>} />
      )} />
  )
}

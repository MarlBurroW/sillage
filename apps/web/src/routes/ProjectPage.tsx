import { BookOpen, Bot, Brain, CalendarClock, FileText, FolderOpen, GitBranch, GitPullRequest, Globe, Lock, PlugZap, SlidersHorizontal, SquareKanban, Users } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { ProjectDto } from '@sillage/protocol'
import { ProjectAgentTools } from '../components/agent-tools/AgentTools'
import { ProjectBrowserProfiles } from '../components/browser/ProjectBrowserProfiles'
import { ProjectInstructionsIcon } from '../components/instructions/InstructionsPlace'
import { ProjectMcpServers } from '../components/mcp/ProjectMcpServers'
import { ShowOnDiskItem } from '../components/NativeFiles'
import { ProjectMenuItems } from '../components/nav/ProjectMenuItems'
import { PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import { PhoneMemory } from '../components/phone/PhoneMemory'
import { PhoneScreen } from '../components/phone/PhoneScreen'
import { ProjectDefaults } from '../components/project/ProjectDefaults'
import { ProjectGeneral } from '../components/project/ProjectGeneral'
import { ProjectInstructionsTab } from '../components/project/ProjectInstructionsTab'
import { ProjectMemoryTab } from '../components/project/ProjectMemoryTab'
import { ProjectPullRules } from '../components/project/ProjectPullRules'
import { ProjectPanelRow } from '../components/panel/ProjectPanelRow'
import { ProjectMark } from '../components/ProjectMark'
import { PullRequestSettings } from '../components/pull-requests/PullRequestSettings'
import { ProjectSkills } from '../components/skills/ProjectSkills'
import { BarPiece, ListCards, MenuItem, Page, PageBar, PageBody, PageState, ScreenButton, TabStrip } from '../components/ui'
import { useKeptContent } from '../components/ui/KeptContent'
import { WorktreeBoard } from '../components/WorktreeBoard'
import { WorktreeStateIcon } from '../components/WorktreeTag'
import { useAllConversations } from '../lib/conversations'
import { useFeature } from '../lib/features'
import { useTranslate } from '../lib/i18n'
import { useCapability } from '../lib/instance'
import { useProjectDraft } from '../lib/project-draft'
import { useProjects } from '../lib/projects'
import { usePullRequestProject } from '../lib/pull-requests'
import { usePhoneLayout } from '../lib/viewport'

export function ProjectPage() {
  const { projectId } = useParams()
  const { data: projects, isPending, refetch } = useProjects()
  const { data: conversations } = useAllConversations()
  const t = useTranslate()
  const project = projects?.find((p) => p.id === projectId)
  if (isPending) return <PageLoading />
  if (!projects) return <PageLoadError retry={() => refetch()} />
  if (!project) return <PageNotFound title={t('project.notFound')} />

  return <ProjectWorkspace key={project.id} project={project} hasConversations={Boolean(conversations?.some((c) => c.projectId === project.id))} />
}

const PROJECT_SECTIONS = [
  { key: 'general', icon: FolderOpen },
  { key: 'agents', icon: Bot },
  { key: 'instructions', icon: FileText },
  { key: 'memory', icon: Brain },
  { key: 'skills', icon: BookOpen },
  { key: 'mcp', icon: PlugZap },
  { key: 'browsers', icon: Globe },
  { key: 'worktrees', icon: GitBranch },
  { key: 'pullRequests', icon: GitPullRequest },
] as const

function ProjectWorkspace({ project, hasConversations }: { project: ProjectDto; hasConversations: boolean }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const sharedProjects = useCapability('sharedProjects')
  const pullRequests = useFeature('pullRequestWatch')
  const phone = usePhoneLayout()
  const policy = usePullRequestProject(project.id, project.git !== null)
  const form = useProjectDraft(project)
  const nameField = useRef<HTMLInputElement>(null)
  // Existing sidebar links use #worktrees; new links carry a shareable category.
  const requested = params.get('section') ?? (location.hash === '#worktrees' ? 'worktrees' : 'general')
  // Asked for by the address, its tab is there while its repository is looked up: another would show in the meantime.
  const pulls = pullRequests && (policy.data ? !!policy.data.repo : !phone && project.git !== null && requested === 'pullRequests')
  const sections = PROJECT_SECTIONS.filter((section) =>
    (section.key !== 'pullRequests' || pulls) &&
    // Worktrees have a page of their own on larger screens.
    (section.key !== 'agents' || project.isOwner) && (section.key !== 'worktrees' || (phone && project.git !== null)))
  const active = sections.find((section) => section.key === requested)?.key ?? 'general'
  const [visited, setVisited] = useState<Set<string>>(() => new Set([active]))
  useEffect(() => {
    setVisited((previous) => previous.has(active) ? previous : new Set([...previous, active]))
  }, [active])
  const { place, keep } = useKeptContent()

  const choose = (section: string) => {
    const search = new URLSearchParams(params)
    search.set('section', section)
    return `?${search}`
  }
  const visibility = t(project.visibility === 'shared' ? 'project.visibility.shared' : 'project.visibility.private')
  // Mount on first visit, then keep drafts across categories; the page remembers where each was left.
  const content = sections.map(({ key }) => visited.has(key) || active === key ? (
    <section key={key} aria-label={t(`project.section.${key}`)} hidden={active !== key}>
      <div className={phone ? 'flex flex-col gap-5 px-4 pt-3 pb-4' : undefined}>
        {key === 'general' ? <ProjectGeneral project={project} form={form} hasConversations={hasConversations} nameField={nameField} /> : null}
        {key === 'agents' ? <Stack phone={phone}>
          <ProjectDefaults projectId={project.id} defaults={project.defaultConfig} />
          <ProjectAgentTools projectId={project.id} overrides={project.agentTools} crossProjects={project.crossProjects} isOwner={project.isOwner} />
        </Stack> : null}
        {key === 'instructions' ? <ProjectInstructionsTab key={project.id} projectId={project.id} /> : null}
        {key === 'memory' ? phone ? <PhoneMemory projectId={project.id} /> : <ProjectMemoryTab projectId={project.id} /> : null}
        {key === 'skills' ? <ProjectSkills projectId={project.id} isOwner={project.isOwner} /> : null}
        {key === 'mcp' ? <ProjectMcpServers projectId={project.id} isOwner={project.isOwner} /> : null}
        {key === 'browsers' ? <ProjectBrowserProfiles projectId={project.id} isOwner={project.isOwner} /> : null}
        {key === 'pullRequests' ? phone ? policy.data ? <PullRequestSettings projectId={project.id} data={policy.data} isOwner={project.isOwner} /> : null
          : <PageState query={policy} rows={3} icon={<GitPullRequest size={22} />} failed={t('project.pulls.loadError')}>
              {(data) => <ProjectPullRules projectId={project.id} data={data} isOwner={project.isOwner} />}
            </PageState> : null}
        {key === 'worktrees' ? <WorktreeBoard projectId={project.id} isRepository={project.git !== null} canClean={project.isOwner} showEmpty /> : null}
      </div>
    </section>
  ) : null)

  // On a phone the sections are chips of its bar, and going between them adds nothing to go back through.
  if (phone) return <>
    <PhoneScreen title={project.name} mark={<ProjectMark project={project} size={26} />} memory={`project:${project.id}:${active}`} restore="always"
      detail={<>
        {sharedProjects ? <><span>{visibility}</span><span aria-hidden>·</span></> : null}
        {project.git ? <>
          <span className="truncate">{project.git.branch}</span>
          <span aria-hidden>·</span>
          <span>{t(project.git.isDirty ? 'project.git.dirty' : 'project.git.clean')}</span>
        </> : <span>{t('project.git.none')}</span>}
      </>}
      actions={<ScreenButton label={t('project.board.open')} onClick={() => navigate(`/p/${project.id}/board`)}><SquareKanban aria-hidden /></ScreenButton>}
      row={<TabStrip look="chips" label={t('project.navigation')} value={active}
        items={sections.map(({ key }) => ({ value: key, label: t(`project.section.${key}`), to: { pathname: location.pathname, search: choose(key) } }))} />}
    >
      {place}
    </PhoneScreen>
    {keep(content)}
  </>

  if (requested === 'worktrees' && project.git) return <Navigate replace to={`/p/${project.id}/worktrees`} />

  const rename = () => {
    // Its field is on the first tab, there already or in a moment.
    if (active !== 'general') void navigate({ search: choose('general') })
    requestAnimationFrame(() => {
      nameField.current?.focus()
      nameField.current?.select()
    })
  }
  // The content comes second here as on a phone, or React would start it afresh between the two.
  return <>
    <ProjectPanelRow projectId={project.id}>
      <Page className="flex-1">
        <PageBar panel mark={<SlidersHorizontal size={20} />} title={t('project.settings.title')} belongs={project.name}
          context={<>
            <BarPiece wide>{project.name}</BarPiece>
            {sharedProjects ? <BarPiece secondary icon={project.visibility === 'shared' ? <Users size={12} /> : <Lock size={12} />}>{visibility}</BarPiece> : null}
            {project.git ? (
              <BarPiece secondary label={t(project.git.isDirty ? 'project.git.dirty' : 'project.git.clean')}
                icon={<WorktreeStateIcon size={12} state={project.git.isDirty ? 'dirty' : 'merged'} />}><code className="font-mono">{project.git.branch}</code></BarPiece>
            ) : <BarPiece secondary>{t('project.git.none')}</BarPiece>}
          </>}
          tabsLabel={t('project.navigation')} tab={active}
          tabs={sections.map(({ key, icon: Icon }) => ({
            value: key,
            label: t(`project.section.${key}`),
            icon: key === 'instructions' ? <ProjectInstructionsIcon projectId={project.id} size={16} /> : <Icon size={16} />,
            to: { pathname: location.pathname, search: choose(key) },
          }))}
          more={project.isOwner ? <ProjectMenuItems variant="dropdown" project={project} onRename={rename} /> : <>
            <MenuItem icon={<SquareKanban size={14} />} onSelect={() => navigate(`/p/${project.id}/board`)}>{t('shell.project.board')}</MenuItem>
            <MenuItem icon={<CalendarClock size={14} />} onSelect={() => navigate(`/p/${project.id}/schedules`)}>{t('schedule.title')}</MenuItem>
            <ShowOnDiskItem path={project.workspacePath} />
          </>} />
        <PageBody memory={`project:${project.id}:${active}`} restore="always">{place}</PageBody>
      </Page>
    </ProjectPanelRow>
    {keep(content)}
  </>
}

/** Two lists of one tab: their own spacing on a phone comes from its page. */
const Stack = ({ phone, children }: { phone: boolean; children: ReactNode }) => phone ? children : <ListCards>{children}</ListCards>

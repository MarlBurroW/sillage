import { newConversationPath, type ProjectDto } from '@sillage/protocol'
import { Archive, Brain, CalendarClock, Ellipsis, Files, Folder, FolderGit2, FolderPlus, GitPullRequestArrow, ListFilter, Minus, Plus, RefreshCw, Search, SlidersHorizontal, SquareKanban } from 'lucide-react'
import { useCallback, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { sessionsPath } from '../../lib/back-target'
import { useToggleFavorite } from '../../lib/conversations'
import { useRefreshLists } from '../../lib/conversation-status'
import { edgeFade } from '../../lib/edge-fade'
import { useTranslate } from '../../lib/i18n'
import { openPalette } from '../../lib/open-palette'
import { useTopics } from '../../lib/topics'
import { useRailProjects } from '../../lib/rail-projects'
import { useUnreadableNotice } from '../../lib/unreadable'
import { LinesLoading, PageNotFound } from '../PageLoading'
import { useNavModel } from '../nav/nav-model'
import { useProjectFigures, useProjectSessions } from '../nav/project-sessions'
import { ProjectMenuItems } from '../nav/ProjectMenuItems'
import { TopicCreationContext } from '../nav/topic-creation'
import { tourAnchor } from '../tour/anchors'
import { Button, EmptyState, Menu, MenuItem, MenuSeparator, ScreenButton } from '../ui'
import { LoadError } from '../ui/Loading'
import { BarSearch } from './BarSearch'
import { useCurrentProject } from './current-project'
import { ListNote } from './ListNote'
import { PhoneScreen } from './PhoneScreen'
import { ProjectRename } from './ProjectRename'
import { ProjectStrip } from './ProjectStrip'
import { Archives, SessionGroups } from './SessionGroups'

/**
 * The phone's first screen: the projects, and the sessions of one. Everything of the project is one
 * tap from here, and each session is one push deeper.
 */
export function ProjectsScreen() {
  const { projectId } = useParams()
  const { projects, projectsPending, reloadProjects } = useNavModel()
  const fallback = useCurrentProject()
  const t = useTranslate()
  const project = projects?.find((entry) => entry.id === projectId)

  if (project) return <ProjectSessions project={project} />
  if (projectsPending) return <Frame><LinesLoading label={t('project.loading')} /></Frame>
  if (!projects) return <Frame><LoadError retry={() => reloadProjects()} /></Frame>
  // An address without a project, or with one that is gone.
  if (!projectId && fallback) return <Navigate to={sessionsPath(fallback.id)} replace />
  if (projectId) return <PageNotFound title={t('project.notFound')} />
  return <Frame><NoProject /></Frame>
}

function Frame({ children }: { children: ReactNode }) {
  const t = useTranslate()
  return <PhoneScreen title={t('phoneNav.projects')} actions={<SearchButton />}>{children}</PhoneScreen>
}

/** Everything there is to find, from anywhere in the app: the palette of a computer. */
function SearchButton() {
  const t = useTranslate()
  return <ScreenButton label={t('shell.search')} onClick={openPalette} {...tourAnchor('palette')}><Search aria-hidden /></ScreenButton>
}

function NoProject() {
  const t = useTranslate()
  const navigate = useNavigate()
  return <EmptyState alone icon={<Folder size={22} />} title={t('shell.projects.empty')}
    action={<Button icon={<Plus size={16} />} onClick={() => { void navigate('/projects/new') }}>{t('projects.create.title')}</Button>} />
}

function ProjectSessions({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const sessions = useProjectSessions(project.id)
  const unreadable = useUnreadableNotice('conversations')
  const { projects, visits } = useNavModel()
  const rail = useRailProjects(projects, visits, project.id)
  const { refreshing, refresh } = useRefreshLists()
  const toggleFavorite = useToggleFavorite()
  const { active, archived, view: { archiveOpen, filterOpen, filter }, setView } = sessions
  // Rows shown before their topics are known would jump into them.
  const ungrouped = useTopics(project.id).isLoading && active.some((entry) => entry.topicId)
  const [renaming, setRenaming] = useState(false)
  /** A topic being named: from the menu, or a row's « New topic… », which files the row in it. */
  const [creating, setCreating] = useState<{ conversationId: string | null } | null>(null)
  /** Opened by a tap just now, the field is typed in; found open on the way back, it is only read. */
  const [typing, setTyping] = useState(false)
  const createFor = useCallback((conversationId: string) => setCreating({ conversationId }), [])

  return (
    <PhoneScreen
      title={t('phoneNav.projects')} memory={`sessions:${project.id}`} restore="always" onRefresh={refresh} refreshing={refreshing} data-project-sessions={project.id}
      actions={<>
        <SearchButton />
        <Menu trigger={<ScreenButton label={t('shell.project.actions', { name: project.name })}><Ellipsis aria-hidden /></ScreenButton>}>
          <MenuItem opensField icon={<ListFilter size={14} />} onSelect={() => { setTyping(true); setView({ filterOpen: true }) }}>{t('shell.sessions.filter')}</MenuItem>
          <MenuItem opensField icon={<FolderPlus size={14} />} onSelect={() => setCreating({ conversationId: null })}>{t('shell.topics.new')}</MenuItem>
          <MenuItem icon={<RefreshCw size={14} />} disabled={refreshing} onSelect={refresh}>{t('shell.refresh')}</MenuItem>
          <MenuSeparator />
          {project.isOwner ? <ProjectMenuItems variant="dropdown" project={project} onRename={() => setRenaming(true)} />
            : <MenuItem icon={<SlidersHorizontal size={14} />} onSelect={() => { void navigate(`/p/${project.id}`) }}>{t('shell.project.settings')}</MenuItem>}
          <MenuSeparator />
          {rail.isKept(project.id)
            ? <MenuItem icon={<Minus size={14} />} disabled={!rail.canRemove} onSelect={() => rail.setKept(project, false)}>{t('phoneNav.projects.unkeep')}</MenuItem>
            : <MenuItem icon={<Plus size={14} />} onSelect={() => rail.setKept(project, true)}>{t('phoneNav.projects.keep')}</MenuItem>}
        </Menu>
      </>}
      search={filterOpen ? <BarSearch label={t('shell.sessions.search')} value={filter} focus={typing} onChange={(value) => setView({ filter: value })}
        onClose={() => { setTyping(false); setView({ filterOpen: false, filter: '' }) }} /> : null}
      over={<ProjectRename project={project} open={renaming} onOpenChange={setRenaming} />}
    >
      <ProjectStrip current={project} />
      <Views project={project} />
      <section aria-label={t('shell.project.sessions')} data-phone-sessions={project.id} {...tourAnchor('column')}>
        {sessions.isPending || ungrouped ? <LinesLoading label={t('sessionRef.loading')} /> : !sessions.known ? <LoadError retry={() => sessions.refetch()} /> : (
          <TopicCreationContext.Provider value={createFor}>
            <SessionGroups key={project.id} projectId={project.id} sessions={sessions} toggleFavorite={toggleFavorite} creating={creating} onCreated={() => setCreating(null)} />
            {active.length === 0 ? <EmptyState icon={<Folder size={22} />} title={unreadable ?? t('shell.conversations.empty')}
              action={<Button icon={<Plus size={16} />} onClick={() => { void navigate(newConversationPath(project.id)) }}>{t('draft.title')}</Button>} /> : null}
            {sessions.none ? <ListNote>{t('shell.sessions.noResults')}</ListNote> : null}
            <Archives icon={<Archive size={16} aria-hidden />} conversations={archived} open={archiveOpen} onOpenChange={(open) => setView({ archiveOpen: open })} toggleFavorite={toggleFavorite} />
            {/* One count for every project and the discussions, as the line says: where a missing one belongs is not told. */}
            {unreadable && active.length > 0 ? <ListNote>{unreadable}</ListNote> : null}
          </TopicCreationContext.Provider>
        )}
      </section>
    </PhoneScreen>
  )
}

/** What a project holds besides its sessions, each a page of its own. What waits for a review is counted in amber, finished trees in green. */
function Views({ project }: { project: ProjectDto }) {
  const t = useTranslate()
  const { features, review, trees, toReview } = useProjectFigures(project)
  return (
    <nav ref={edgeFade} className="phone-views edge-fade" aria-label={t('shell.project.views')}>
      {features('board') ? <View to={`/p/${project.id}/board`} icon={<SquareKanban aria-hidden />} name="board" figure={review} tone="caution"
        said={review > 0 ? t('shell.project.boardReview', { count: String(review) }) : undefined}>{t('shell.project.board')}</View> : null}
      <View to={`/p/${project.id}/files`} icon={<Files aria-hidden />} name="files">{t('phoneNav.files')}</View>
      {toReview !== null ? <View to={`/p/${project.id}/pulls`} icon={<GitPullRequestArrow aria-hidden />} name="pulls" figure={toReview} tone="caution"
        said={toReview > 0 ? t(toReview > 1 ? 'pulls.rail.many' : 'pulls.rail.one', { count: toReview }) : undefined}>{t('pulls.title')}</View> : null}
      {features('schedules') ? <View to={`/p/${project.id}/schedules`} icon={<CalendarClock aria-hidden />} name="schedules">{t('phoneNav.schedules')}</View> : null}
      <View to={`/p/${project.id}?section=memory`} icon={<Brain aria-hidden />} name="memory">{t('project.section.memory')}</View>
      {trees ? <View to={`/p/${project.id}?section=worktrees`} icon={<FolderGit2 aria-hidden />} name="worktrees" figure={trees.done} tone="positive"
        said={trees.done > 0 ? t(trees.done > 1 ? 'shell.project.worktreesDone.many' : 'shell.project.worktreesDone.one', { count: String(trees.done) }) : undefined}>{t('shell.project.worktrees')}</View> : null}
      <View to={`/p/${project.id}`} icon={<SlidersHorizontal aria-hidden />} name="settings">{t('shell.project.settingsLine')}</View>
    </nav>
  )
}

function View({ to, icon, name, figure = 0, tone, said, children }: { to: string; icon: ReactNode; name: string; figure?: number; tone?: 'caution' | 'positive'; said?: string; children: string }) {
  return (
    <Link to={to} className="phone-view" data-project-view={name} aria-label={said ? `${children} · ${said}` : undefined}>
      {icon}{children}{figure > 0 ? <span className="phone-view-figure" data-tone={tone}>{figure}</span> : null}
    </Link>
  )
}

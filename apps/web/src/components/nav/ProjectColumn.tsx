import type { ProjectDto } from '@sillage/protocol'
import { CalendarClock, Folder, FolderGit2, FolderPlus, GitPullRequestArrow, Minus, MoreHorizontal, Plus, RefreshCw, Search, SlidersHorizontal, SquareKanban, SquareTerminal, Users, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useRefreshLists } from '../../lib/conversation-status'
import { relativeDate } from '../../lib/dates'
import { giveFocus } from '../../lib/focus-ring'
import { homeRelativePath } from '../../lib/home-path'
import { useTranslate } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { useLogoHue } from '../../lib/logo-hue'
import { queryKeys } from '../../lib/query-keys'
import { useRovingFocus } from '../../lib/roving-focus'
import { useHeard } from '../../lib/use-answered'
import { useUpdateProject } from '../../lib/projects'
import type { RailProjects } from '../../lib/rail-projects'
import { useUnreadableNotice } from '../../lib/unreadable'
import { LoadError, Skeleton } from '../ui/Loading'
import { SessionListLoading } from './ProjectLoading'
import { ProjectMark } from '../ProjectMark'
import { Tooltip } from '../ui/Tooltip'
import { IconButton, Menu, MenuItem, MenuSeparator } from '../ui'
import { ArchivesFoot, ColumnHeading, FoldKey, NewConversationLink, useColumnScroll } from './chrome'
import { fieldAttributes } from '../../lib/field-kind'
import { useProjectFigures, useProjectSessions } from './project-sessions'
import { ProjectMenuItems } from './ProjectMenuItems'
import { SessionRow, type FavoriteMutation } from './SessionRow'
import { RenameInput } from './shared'
import { TopicCreationContext } from './topic-creation'
import { TopicList } from './TopicList'

/**
 * A project's column: its views, then its sessions over all the height left. Nothing global sits
 * above them any more, so the list needs no "show more" step.
 */
export function ProjectColumn({ project, rail, toggleFavorite }: {
  project: ProjectDto
  /** Whether the rail keeps this project, and what changes that. */
  rail: RailProjects
  toggleFavorite: FavoriteMutation
}) {
  const t = useTranslate()
  const sessions = useProjectSessions(project.id)
  const unreadable = useUnreadableNotice('conversations')
  const { data: instance } = useInstance()
  const logo = useLogoHue(project.image?.url)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const updateProject = useUpdateProject()
  const { refreshing, refresh } = useRefreshLists()
  const { active, archived, archivedFound, setView, view: { archiveOpen, filterOpen, filter }, filtering, matches } = sessions
  const archivesShown = filtering || archiveOpen
  // Shown before their topics are known, sessions stand loose then leave for them: the lines below go up under the pointer.
  const filed = useHeard([queryKeys.topics.ofProject(project.id)]) || !active.some((entry) => entry.topicId)
  const list = useColumnScroll(project.id)
  const [editing, setEditing] = useState(false)
  // A topic being named: from the heading's button, or a row's "New topic…" that files the row in it.
  const [creatingTopic, setCreatingTopic] = useState<{ conversationId: string | null } | null>(null)
  const filterKey = useRef<HTMLButtonElement>(null)
  const banner = useRovingFocus({ axis: 'x' })

  return (
    <>
      {/* The banner: identity and views on a halo in the logo's hue, else the theme's (sidebar.css). */}
      <div className="project-banner" data-halo={logo ? 'logo' : undefined}
        style={logo ? { '--halo-source': `oklch(0.7 ${logo.chroma} ${logo.hue})` } as CSSProperties : undefined}>
        <div ref={banner} className="nav-column-head">
          {/* The mark opens the settings, the shortest way there; the name keeps double-click renaming.
              It is the rail's mark, so a project without an image keeps the same face in both places. */}
          <Tooltip label={t('shell.project.settings')}>
            <Link to={`/p/${project.id}`} aria-label={t('shell.project.settings')} className="nav-column-mark hit">
              <ProjectMark project={project} size={34} />
            </Link>
          </Tooltip>
          <h2>
            {editing ? (
              <RenameInput value={project.name} label={t('shell.rename')} onCancel={() => setEditing(false)} onCommit={(draft) => {
                setEditing(false)
                const name = draft.trim()
                if (name && name !== project.name) updateProject.mutate({ id: project.id, name })
              }} className="nav-banner-rename" />
            ) : (
              // Double-click renames, as in file explorers.
              <span className="flex min-w-0 items-center gap-2" title={project.name} onDoubleClick={() => { if (project.isOwner) setEditing(true) }}>
                <span className="truncate">{project.name}</span>
                {/* A project shell is running: reminder for development servers left behind closed sessions. */}
                {project.activeTerminals > 0 ? <SquareTerminal size={12} className="shrink-0 text-positive" aria-label={t('shell.project.terminals')} /> : null}
                {/* Mark only shared projects: private is normal and a lock on every project adds no information. */}
                {project.visibility === 'shared' ? <Users size={12} className="shrink-0 text-ink-faint" aria-label={t('shell.project.shared')} /> : null}
              </span>
            )}
            {/* The folder under the name, home shortened to ~; the full path in the tooltip. */}
            <Tooltip label={project.workspacePath}>
              <span className="project-banner-path"><Folder size={12} aria-hidden /><span>{homeRelativePath(project.workspacePath, instance?.homeDir)}</span></span>
            </Tooltip>
          </h2>
          <span className="nav-column-actions">
            <Menu trigger={<IconButton label={t('shell.project.actions', { name: project.name })} size="sm"><MoreHorizontal size={16} /></IconButton>}>
              {project.isOwner ? <ProjectMenuItems variant="dropdown" project={project} onRename={() => setEditing(true)} />
                : <MenuItem icon={<SlidersHorizontal size={14} />} onSelect={() => navigate(`/p/${project.id}`)}>{t('shell.project.settings')}</MenuItem>}
              <MenuSeparator />
              {rail.isKept(project.id)
                ? <MenuItem icon={<Minus size={14} />} disabled={!rail.canRemove} onSelect={() => rail.setKept(project, false)}>{t('shell.rail.remove')}</MenuItem>
                : <MenuItem icon={<Plus size={14} />} onSelect={() => rail.setKept(project, true)}>{t('shell.rail.add')}</MenuItem>}
              <MenuItem icon={<RefreshCw size={14} />} disabled={refreshing} onSelect={refresh}>{t('shell.refresh')}</MenuItem>
            </Menu>
            <FoldKey />
          </span>
        </div>
        <ViewBar project={project} onSettings={pathname === `/p/${project.id}`} />
      </div>
      <NewConversationLink projectId={project.id} />
      {filterOpen ? (
        <SessionFilter value={filter} onChange={(value) => setView({ filter: value })} onEnter={() => giveFocus(list.current?.querySelector<HTMLElement>('.desk-side-row .desk-open'))} onClose={() => {
          setView({ filterOpen: false, filter: '' })
          requestAnimationFrame(() => filterKey.current?.focus({ preventScroll: true }))
        }} />
      ) : (
        <ColumnHeading label={t('shell.project.sessions')} count={sessions.known ? active.length : undefined}>
          <IconButton ref={filterKey} label={t('shell.sessions.filter')} size="sm" onClick={() => setView({ filterOpen: true })}><Search size={14} /></IconButton>
          <IconButton label={t('shell.topics.new')} size="sm" onClick={() => setCreatingTopic({ conversationId: null })}><FolderPlus size={14} /></IconButton>
        </ColumnHeading>
      )}
      <div ref={list} className="nav-column-scroll" data-sidebar-session-scroll={project.id}>
        {sessions.isPending || (sessions.known && !filed) ? <SessionListLoading /> : !sessions.known ? <LoadError retry={() => sessions.refetch()} /> : <>
          <TopicCreationContext.Provider value={(conversationId) => setCreatingTopic({ conversationId })}>
            <TopicList projectId={project.id} active={active} matches={matches} filtering={filtering} toggleFavorite={toggleFavorite}
              creating={creatingTopic} onCreated={() => setCreatingTopic(null)} />
          </TopicCreationContext.Provider>
          {active.length === 0 && !unreadable ? <p className="nav-column-none">{t('shell.conversations.empty')}</p> : null}
          {sessions.none && archivedFound.length === 0 ? <p role="status" className="nav-column-none">{t('shell.sessions.noResults')}</p> : null}
        </>}
      </div>
      {/* The filter reaches them too: they open on what they hold, and leave when they hold nothing. */}
      {archivedFound.length > 0 ? (
        <ArchivesFoot space={project.id} count={filtering ? archivedFound.length : archived.length} open={archivesShown} disabled={filtering} onOpenChange={(open) => setView({ archiveOpen: open })}>
          {archivedFound.map((conversation) => <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} draggable={false} />)}
        </ArchivesFoot>
      ) : null}
    </>
  )
}

/** Takes the place of the heading of the list it filters. */
function SessionFilter({ value, onChange, onEnter, onClose }: { value: string; onChange: (value: string) => void; onEnter: () => void; onClose: () => void }) {
  const t = useTranslate()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus({ preventScroll: true }), [])
  return (
    <div className="sidebar-sessions-heading nav-session-filter">
      <label className="desk-search">
        <Search size={14} aria-hidden="true" />
        <input {...fieldAttributes('search')} ref={field} type="search" value={value} onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              return onEnter()
            }
            if (event.key !== 'Escape') return
            event.stopPropagation()
            onClose()
          }}
          aria-label={t('shell.sessions.search')} placeholder={t('shell.sessions.search.short')} />
      </label>
      <IconButton size="sm" label={t('shell.sessions.clear')} onClick={onClose}><X size={14} /></IconButton>
    </div>
  )
}

/**
 * The project's views on one row of icons, each with the one figure worth a glance: cards awaiting
 * review (amber, the only queue asking for attention) or else open cards, finished worktrees (the
 * session list's merged green) or else trees in progress, and automations. Names and full counts
 * sit in the tooltip and the accessible description, so the sessions keep the height.
 */
function ViewBar({ project, onSettings }: { project: ProjectDto; onSettings: boolean }) {
  const t = useTranslate()
  const { features, review, open, trees, toReview, tasks, tasksPending } = useProjectFigures(project)
  const boardDetail = open > 0
    ? [t(open > 1 ? 'shell.project.boardOpen.many' : 'shell.project.boardOpen.one', { count: String(open) }),
      review > 0 ? t('shell.project.boardReview', { count: String(review) }) : null].filter(Boolean).join(' · ')
    : undefined
  const { active, done } = trees ?? { active: 0, done: 0 }
  const treesDetail = [active > 0 ? t(active > 1 ? 'shell.project.worktreesActive.many' : 'shell.project.worktreesActive.one', { count: String(active) }) : null,
    done > 0 ? t(done > 1 ? 'shell.project.worktreesDone.many' : 'shell.project.worktreesDone.one', { count: String(done) }) : null].filter(Boolean).join(' · ')
  const next = tasks?.reduce<number | null>((soonest, task) => task.nextRunAt !== null && (soonest === null || task.nextRunAt < soonest) ? task.nextRunAt : soonest, null) ?? null
  const tasksDetail = tasks?.length
    ? [t(tasks.length > 1 ? 'shell.project.automationsCount.many' : 'shell.project.automationsCount.one', { count: String(tasks.length) }),
      next === null ? null : t('shell.project.automationsNext', { when: relativeDate(next) })].filter(Boolean).join(' · ')
    : undefined
  return (
    <ul ref={useRovingFocus({ axis: 'x' })} className="nav-view-bar" aria-label={t('shell.project.views')}>
      {features('board') ? <ViewCell to={`/p/${project.id}/board`} icon={<SquareKanban size={16} />} label={t('shell.project.board')} detail={boardDetail}
        figure={review > 0 ? <span className="nav-view-figure" data-tone="caution">{review}</span> : open > 0 ? <span className="nav-view-figure">{open}</span> : null} /> : null}
      {trees ? <ViewCell to={`/p/${project.id}/worktrees`} icon={<FolderGit2 size={16} />} label={t('shell.project.worktrees')} detail={treesDetail}
        figure={done > 0 ? <span className="nav-view-figure" data-tone="positive">{done}</span> : <span className="nav-view-figure">{active}</span>} /> : null}
      {toReview !== null ? <ViewCell to={`/p/${project.id}/pulls`} icon={<GitPullRequestArrow size={16} />} label={t('pulls.title')}
        detail={toReview > 0 ? t(toReview > 1 ? 'pulls.rail.many' : 'pulls.rail.one', { count: toReview }) : undefined}
        figure={toReview > 0 ? <span className="nav-view-figure" data-tone="caution">{toReview}</span> : null} /> : null}
      {features('schedules') ? <ViewCell to={`/p/${project.id}/schedules`} icon={<CalendarClock size={16} />} label={t('schedule.sidebar.heading')} detail={tasksDetail}
        figure={tasks ? (tasks.length > 0 ? <span className="nav-view-figure">{tasks.length}</span> : null) : tasksPending ? <Skeleton className="h-3 w-3" /> : null} /> : null}
      {/* Members open it too: the page shows them the configuration they work under, read-only. */}
      <ViewCell to={`/p/${project.id}`} current={onSettings} icon={<SlidersHorizontal size={16} />} label={t('shell.project.settingsLine')} />
    </ul>
  )
}

/**
 * One view of the bar. Without `current`, the route decides (NavLink, sub-pages included); the
 * project page passes it, since its tabs share one path.
 */
function ViewCell({ to, current, icon, label, detail, figure }: {
  to: string
  current?: boolean
  icon: ReactNode
  label: string
  detail?: string
  figure?: ReactNode
}) {
  const describedBy = useId()
  const props = { to, 'aria-label': label, 'aria-describedby': detail ? describedBy : undefined, className: 'nav-view-cell' }
  const content = <>{icon}{figure}{detail ? <span id={describedBy} hidden>{detail}</span> : null}</>
  return (
    <li>
      <Tooltip side="bottom" label={<><span className="font-medium">{label}</span>{detail ? <span className="block text-ink-faint">{detail}</span> : null}</>}>
        {current === undefined
          ? <NavLink {...props}>{content}</NavLink>
          : <Link {...props} aria-current={current ? 'page' : undefined}>{content}</Link>}
      </Tooltip>
    </li>
  )
}

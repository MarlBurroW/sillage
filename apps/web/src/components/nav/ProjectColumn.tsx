import type { ProjectDto } from '@sillage/protocol'
import { Archive, CalendarClock, ChevronRight, Folder, FolderGit2, FolderPlus, GitPullRequestArrow, Minus, MoreHorizontal, Plus, RefreshCw, Search, SlidersHorizontal, SquareKanban, SquareTerminal, Users, X } from 'lucide-react'
import { useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAllConversations } from '../../lib/conversations'
import { useRefreshLists } from '../../lib/conversation-status'
import { relativeDate } from '../../lib/dates'
import { homeRelativePath } from '../../lib/home-path'
import { useTranslate } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { useLogoHue } from '../../lib/logo-hue'
import { useUpdateProject } from '../../lib/projects'
import type { RailProjects } from '../../lib/rail-projects'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useWorktreeStatuses, worktreeCounts } from '../../lib/worktrees'
import { useSchedules } from '../../lib/schedules'
import { LoadError, Skeleton } from '../ui/Loading'
import { SessionListLoading } from './ProjectLoading'
import { ProjectMark } from '../ProjectMark'
import { Tooltip } from '../ui/Tooltip'
import { IconButton, Menu, MenuItem, MenuSeparator, cx } from '../ui'
import { ColumnHead, ColumnHeading, NewConversationLink, useNavChrome } from './chrome'
import { useFeatures } from '../../lib/features'
import { usePullRequestInbox } from '../../lib/pull-request-inbox'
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
  const sessions = useAllConversations()
  const unreadable = useUnreadableNotice('conversations')
  const { data: instance } = useInstance()
  const logo = useLogoHue(project.image?.url)
  const conversations = useMemo(() => (sessions.data ?? []).filter((entry) => entry.projectId === project.id), [sessions.data, project.id])
  const navigate = useNavigate()
  const { pathname, search, hash } = useLocation()
  const { onNavigate } = useNavChrome()
  const updateProject = useUpdateProject()
  const { refreshing, refresh } = useRefreshLists()
  // Scheduled runs live beneath their task on the scheduling page, not among followed sessions.
  const active = useMemo(() => conversations.filter((entry) => !entry.archivedAt && !entry.scheduleId), [conversations])
  const archived = useMemo(() => conversations.filter((entry) => entry.archivedAt && !entry.scheduleId), [conversations])
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState(false)
  // A topic being named: from the heading's button, or a row's "New topic…" that files the row in it.
  const [creatingTopic, setCreatingTopic] = useState<{ conversationId: string | null } | null>(null)
  const filterInput = useRef<HTMLInputElement>(null)
  const { data: treeStatus } = useWorktreeStatuses(project.id)
  const query = filter.trim().toLocaleLowerCase()
  const matching = active.filter((entry) => !query || entry.title.toLocaleLowerCase().includes(query)
    || treeStatus?.worktrees.some((tree) => tree.conversations.some((link) => link.id === entry.id) && `${tree.name} ${tree.branch ?? ''}`.toLocaleLowerCase().includes(query)))
  const matchingIds = new Set(matching.map((entry) => entry.id))
  const matches = (entry: (typeof active)[number]) => matchingIds.has(entry.id)

  const go = (path: string) => { navigate(path); onNavigate() }
  // The project page holds two views: its worktrees tab marks Worktrees, any other tab Settings.
  const onProjectPage = pathname === `/p/${project.id}`
  const onWorktrees = onProjectPage && (new URLSearchParams(search).get('section') === 'worktrees' || (!search.includes('section=') && hash === '#worktrees'))

  return (
    <>
      {/* The banner: identity and views on a halo in the logo's hue, else the theme's (sidebar.css). */}
      <div className="project-banner" data-halo={logo ? 'logo' : undefined}
        style={logo ? { '--halo-source': `oklch(0.7 ${logo.chroma} ${logo.hue})` } as CSSProperties : undefined}>
        <ColumnHead
          // The mark opens the settings, the shortest way there; the name keeps double-click renaming.
          // It is the rail's mark, so a project without an image keeps the same face in both places.
          lead={<Tooltip label={t('shell.project.settings')}>
            <Link to={`/p/${project.id}`} onClick={onNavigate} aria-label={t('shell.project.settings')} className="nav-column-mark">
              <ProjectMark project={project} size={34} />
            </Link>
          </Tooltip>}
          title={<>
            {editing ? (
              <RenameInput value={project.name} onCancel={() => setEditing(false)} onCommit={(draft) => {
                setEditing(false)
                const name = draft.trim()
                if (name && name !== project.name) updateProject.mutate({ id: project.id, name })
              }} className="h-8 w-full rounded border border-accent bg-sunken px-2 text-sm font-normal outline-none" />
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
              <span className="project-banner-path"><Folder size={11} aria-hidden /><span>{homeRelativePath(project.workspacePath, instance?.homeDir)}</span></span>
            </Tooltip>
          </>}
          actions={<Menu trigger={<IconButton label={t('shell.project.actions', { name: project.name })} size="sm"><MoreHorizontal size={16} /></IconButton>}>
            {project.isOwner ? <ProjectMenuItems variant="dropdown" project={project} onRename={() => setEditing(true)} onNavigate={onNavigate} />
              : <MenuItem icon={<SlidersHorizontal size={14} />} onSelect={() => go(`/p/${project.id}`)}>{t('shell.project.settings')}</MenuItem>}
            <MenuSeparator />
            {rail.isKept(project.id)
              ? <MenuItem icon={<Minus size={14} />} disabled={!rail.canRemove} onSelect={() => rail.setKept(project, false)}>{t('shell.rail.remove')}</MenuItem>
              : <MenuItem icon={<Plus size={14} />} onSelect={() => rail.setKept(project, true)}>{t('shell.rail.add')}</MenuItem>}
            <MenuItem icon={<RefreshCw size={14} />} disabled={refreshing} onSelect={refresh}>{t('shell.refresh')}</MenuItem>
          </Menu>}
        />
        <ViewBar project={project} onSettings={onProjectPage && !onWorktrees} onWorktrees={onWorktrees} />
      </div>
      <NewConversationLink projectId={project.id} />
      <ColumnHeading label={t('shell.project.sessions')} count={sessions.data ? active.length : undefined}>
        <IconButton label={t('shell.sessions.filter')} size="sm" aria-expanded={filterOpen} onClick={() => { setFilterOpen((value) => !value); setFilter(''); if (!filterOpen) requestAnimationFrame(() => filterInput.current?.focus()) }}><Search size={14} /></IconButton>
        <IconButton label={t('shell.topics.new')} size="sm" onClick={() => setCreatingTopic({ conversationId: null })}><FolderPlus size={14} /></IconButton>
      </ColumnHeading>
      {filterOpen && <div className="sidebar-session-filter"><Search size={14} /><input ref={filterInput} type="search" value={filter} onChange={(event) => setFilter(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setFilterOpen(false); setFilter('') } }} aria-label={t('shell.sessions.search')} placeholder={t('shell.sessions.search')} /><IconButton label={t('shell.sessions.clear')} size="sm" onClick={() => { setFilter(''); filterInput.current?.focus() }}><X size={13} /></IconButton></div>}
      <div className="nav-column-scroll" data-sidebar-session-scroll={project.id}>
        {sessions.isPending ? <SessionListLoading /> : !sessions.data ? <LoadError retry={() => sessions.refetch()} /> : <>
          <TopicCreationContext.Provider value={(conversationId) => setCreatingTopic({ conversationId })}>
            <TopicList projectId={project.id} active={active} matches={matches} filtering={Boolean(query)} toggleFavorite={toggleFavorite}
              creating={creatingTopic} onCreated={() => setCreatingTopic(null)} />
          </TopicCreationContext.Provider>
          {active.length === 0 && !unreadable ? <p className="px-3 py-3 text-xs text-ink-faint">{t('shell.conversations.empty')}</p> : null}
          {query && active.length > 0 && !matching.length && <p role="status" className="px-3 py-3 text-xs text-ink-faint">{t('shell.sessions.noResults')}</p>}
        </>}
      </div>
      {archived.length > 0 && <div className="sidebar-archives">
        <button type="button" onClick={() => setArchiveOpen((value) => !value)} aria-expanded={archiveOpen} aria-controls={`sidebar-archives-${project.id}`}><Archive size={14} /><span>{t('shell.conversations.archived', { count: String(archived.length) })}</span><ChevronRight size={12} className={cx('ml-auto', archiveOpen && 'rotate-90')} /></button>
        {archiveOpen && <ul id={`sidebar-archives-${project.id}`}>{archived.map((conversation) => <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} draggable={false} onNavigate={onNavigate} />)}</ul>}
      </div>}
    </>
  )
}

/**
 * The project's views on one row of icons, each with the one figure worth a glance: cards awaiting
 * review (amber, the only queue asking for attention) or else open cards, finished worktrees (the
 * session list's merged green) or else trees in progress, and automations. Names and full counts
 * sit in the tooltip and the accessible description, so the sessions keep the height.
 */
function ViewBar({ project, onWorktrees, onSettings }: { project: ProjectDto; onWorktrees: boolean; onSettings: boolean }) {
  const t = useTranslate()
  const features = useFeatures()
  const { data: trees } = useWorktreeStatuses(project.id)
  const { data: schedules, isPending: schedulesPending } = useSchedules()
  const { data: pulls } = usePullRequestInbox(features('pullRequests'))
  const toReview = pulls?.toReview.filter((pull) => pull.projectId === project.id).length ?? 0
  const review = project.cardCounts.review ?? 0
  const open = (project.cardCounts.todo ?? 0) + (project.cardCounts.in_progress ?? 0) + review
  const boardDetail = open > 0
    ? [t(open > 1 ? 'shell.project.boardOpen.many' : 'shell.project.boardOpen.one', { count: String(open) }),
      review > 0 ? t('shell.project.boardReview', { count: String(review) }) : null].filter(Boolean).join(' · ')
    : undefined
  // Trees appear only once the project has extra ones: the view matters through its counts.
  const { active, done } = worktreeCounts(trees)
  const treesDetail = [active > 0 ? t(active > 1 ? 'shell.project.worktreesActive.many' : 'shell.project.worktreesActive.one', { count: String(active) }) : null,
    done > 0 ? t(done > 1 ? 'shell.project.worktreesDone.many' : 'shell.project.worktreesDone.one', { count: String(done) }) : null].filter(Boolean).join(' · ')
  const tasks = schedules?.filter((task) => task.projectId === project.id)
  const next = tasks?.reduce<number | null>((soonest, task) => task.nextRunAt !== null && (soonest === null || task.nextRunAt < soonest) ? task.nextRunAt : soonest, null) ?? null
  const tasksDetail = tasks?.length
    ? [t(tasks.length > 1 ? 'shell.project.automationsCount.many' : 'shell.project.automationsCount.one', { count: String(tasks.length) }),
      next === null ? null : t('shell.project.automationsNext', { when: relativeDate(next) })].filter(Boolean).join(' · ')
    : undefined
  return (
    <ul className="nav-view-bar" aria-label={t('shell.project.views')}>
      {features('board') ? <ViewCell to={`/p/${project.id}/board`} icon={<SquareKanban size={15} />} label={t('shell.project.board')} detail={boardDetail}
        figure={review > 0 ? <span className="nav-view-figure" data-tone="caution">{review}</span> : open > 0 ? <span className="nav-view-figure">{open}</span> : null} /> : null}
      {trees && trees.worktrees.length > 0 && features('worktrees') ? <ViewCell to={`/p/${project.id}#worktrees`} current={onWorktrees} icon={<FolderGit2 size={15} />} label={t('shell.project.worktrees')} detail={treesDetail}
        figure={done > 0 ? <span className="nav-view-figure" data-tone="positive">{done}</span> : <span className="nav-view-figure">{active}</span>} /> : null}
      {/* Only where the project's origin is on GitHub: elsewhere the view would always be empty. */}
      {features('pullRequests') && pulls?.projects.includes(project.id) ? <ViewCell to={`/p/${project.id}/pulls`} icon={<GitPullRequestArrow size={15} />} label={t('pulls.title')}
        detail={toReview > 0 ? t(toReview > 1 ? 'pulls.rail.many' : 'pulls.rail.one', { count: toReview }) : undefined}
        figure={toReview > 0 ? <span className="nav-view-figure" data-tone="caution">{toReview}</span> : null} /> : null}
      {features('schedules') ? <ViewCell to={`/p/${project.id}/schedules`} icon={<CalendarClock size={15} />} label={t('schedule.sidebar.heading')} detail={tasksDetail}
        figure={tasks ? (tasks.length > 0 ? <span className="nav-view-figure">{tasks.length}</span> : null) : schedulesPending ? <Skeleton className="h-3 w-3" /> : null} /> : null}
      {/* Members open it too: the page shows them the configuration they work under, read-only. */}
      <ViewCell to={`/p/${project.id}`} current={onSettings} icon={<SlidersHorizontal size={15} />} label={t('shell.project.settingsLine')} />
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
  const { onNavigate } = useNavChrome()
  const describedBy = useId()
  const props = { to, onClick: onNavigate, 'aria-label': label, 'aria-describedby': detail ? describedBy : undefined, className: 'nav-view-cell' }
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

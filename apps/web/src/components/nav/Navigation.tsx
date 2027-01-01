import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { ActivityCounts } from '../../lib/activity'
import { useCliUpdateNotice } from '../../lib/agents'
import { useToggleFavorite } from '../../lib/conversations'
import { showNavColumn, useColumnSlide } from '../../lib/column-slide'
import { useRefreshLists } from '../../lib/conversation-status'
import { useTranslate } from '../../lib/i18n'
import { useCapability } from '../../lib/instance'
import { HOME_PATH, NEW_PROJECT_PATH, hasColumn, projectOfSpace, routeSpace, toldByPage, useNavSpace, type NavSpace } from '../../lib/nav-space'
import { useRailProjects } from '../../lib/rail-projects'
import { RESIZE_HANDLE, resizeHandle } from '../../lib/resize-handle'
import { LoadError, Skeleton } from '../ui/Loading'
import { ProjectColumnLoading, SessionListLoading } from './ProjectLoading'
import { useLogout } from '../../lib/session'
import { MAX_WIDTH, MIN_WIDTH, resetSidebarWidth, setNavColumnFolded, setSidebarWidth, useNavColumnFolded } from '../../lib/sidebar'
import { useUpdateNotice } from '../../lib/system'
import { useUnreadableNotice } from '../../lib/unreadable'
import { PullToRefresh } from '../PullToRefresh'
import { Banner, Button, IconButton, cx } from '../ui'
import { ActivityColumn } from './ActivityColumn'
import { AddToRailPopover } from './AddToRailPopover'
import { ColumnHead, NavChromeContext } from './chrome'
import { DiscussionsColumn } from './DiscussionsColumn'
import type { RemoteProject } from '../../lib/machines'
import { remoteLocation } from '../../lib/remote-path'
import { RemoteColumn } from '../machines/RemoteColumn'
import { useNavModel } from './nav-model'
import { NavRail } from './NavRail'
import { NotificationsColumn } from './NotificationsColumn'
import { ProjectColumn } from './ProjectColumn'
import { PullsColumn } from './PullsColumn'
import { SettingsColumn } from '../settings/SettingsColumn'
import { ProjectsDialog } from '../windows'
import { tourAnchor } from '../tour/anchors'

/**
 * Navigation in two levels. The rail selects a space; the column lists what that space holds and
 * nothing else. Where a new feature goes follows from what it is:
 * - a place with its own list becomes a rail entry, and its column is its own;
 * - a view of a project becomes an entry in the project column's view bar (five at most);
 * - something that waits on the user's answer (a session's request, a decision) becomes a kind of
 *   row in Activity; a message that waits on nobody goes to Notifications;
 * - anything else belongs in settings or on the project page, reachable from the palette.
 * The one exception: a few global controls used often sit at the foot of the rail and open no
 * column (the radio switch, the appearance panel).
 *
 * On a phone the same spaces are in the bottom bar, and what a column lists is a page of its own
 * (components/phone).
 */
export function Navigation({ onSearch }: { onSearch: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { user, projects, remote, projectsPending, reloadProjects, conversations, visits, activity, countsOf, total, cutSessions, notifications, benchmarks, automations, pulls, runningBenchmarks, waitingRuns, pathOf, reorder } = useNavModel()
  const unreadable = useUnreadableNotice('conversations')
  const toggleFavorite = useToggleFavorite()
  const logout = useLogout()
  // Without a password, logout would leave an unusable login page.
  const passwordAuth = useCapability('passwordAuth')
  const appUpdateNotice = useUpdateNotice()
  const cliUpdateNotice = useCliUpdateNotice()
  const folded = useNavColumnFolded()
  const { refreshing, refresh } = useRefreshLists()
  const column = useRef<HTMLElement>(null)
  const slide = useColumnSlide(column)
  const [managing, setManaging] = useState(false)

  const fallback: NavSpace | null = projects?.length
    ? `project:${(projects.find((project) => project.id === visits[0]?.projectId) ?? projects[0]!).id}`
    : null
  const space = useNavSpace(fallback)
  const listed = space && hasColumn(space) && !folded ? space : null
  // The page has yet to say whose list it is: the column stands, for nothing to move when it does.
  const awaited = space === null && !folded && toldByPage(pathname)
  const currentProject = projects?.find((project) => project.id === (space ? projectOfSpace(space) : null))

  const rail = useRailProjects(projects, visits, currentProject?.id ?? null)
  const recent = visits.map((visit) => visit.projectId)
  const unseen = (projects ?? []).filter((project) => !rail.isKept(project.id) && project.id !== rail.visiting?.id).map((project) => countsOf(project.id))
  unseen.push(...remote.projects.filter(p => !p.kept && p.space !== space).map(p => p.counts))
  // Running work elsewhere is not a reason to look: only waits and unread reach the entry that lists them.
  const hidden: ActivityCounts = { awaiting: unseen.reduce((sum, counts) => sum + counts.awaiting, 0), running: 0, unread: unseen.reduce((sum, counts) => sum + counts.unread, 0) }

  const select = (target: NavSpace) => {
    const projectId = projectOfSpace(target)
    const root = projectId ? `/p/${projectId}` : remoteLocation(target)?.root ?? `/${target}`
    // Already inside: keep the place (a settings section, a wall view) rather than reset it.
    const inside = target === 'activity' ? routeSpace(pathname) === 'activity' && pathname !== HOME_PATH : pathname === root || pathname.startsWith(`${root}/`)
    // Pressing the current space again puts its column away, like an editor's activity bar.
    if (inside && target === space && hasColumn(target)) { setNavColumnFolded(!folded); return }
    if (hasColumn(target)) setNavColumnFolded(false)
    if (!inside) navigate(pathOf(target))
  }

  // Lists of projects open one without folding it: there, choosing the open project changes nothing.
  const openProject = (id: string) => { if (space !== `project:${id}`) select(`project:${id}`) }
  const openRemote = (project: RemoteProject) => {
    if (space !== project.space) select(project.space)
    else setNavColumnFolded(false)
  }
  const createProject = () => navigate(NEW_PROJECT_PATH)

  const distant = remoteLocation(listed)
  const listedProject = listed ? projectOfSpace(listed) : null
  const project = listedProject ? projects?.find((entry) => entry.id === listedProject) : undefined

  return (
    <NavChromeContext.Provider value={{ onFold: () => showNavColumn(false) }}>
      <div className="sidebar-layout">
        <NavRail
          space={space}
          // Sessions alone, as the column and the wall count them: a benchmark at work lights its own entry.
          total={{ ...total, running: activity.running.length }}
          notifications={notifications}
          benchmarks={benchmarks}
          automations={automations}
          personal={activity.personal}
          pulls={pulls}
          rail={rail}
          countsOf={countsOf}
          hidden={hidden}
          updateNotice={appUpdateNotice || cliUpdateNotice ? t('about.badge.updateAvailable') : undefined}
          username={passwordAuth ? user?.username : undefined}
          home={pathname === HOME_PATH}
          adding={pathname === NEW_PROJECT_PATH}
          onHome={() => navigate(HOME_PATH)}
          onSpace={select}
          onProjectSettings={(id) => { setNavColumnFolded(false); navigate(`/p/${id}`) }}
          onReorder={(draggedId, overId) => reorder(rail.kept.map((project) => project.id), draggedId, overId)}
          onSearch={onSearch}
          onLogout={() => logout.mutate()}
          addProject={(trigger, zone) => (
            <AddToRailPopover trigger={trigger} zone={zone} projects={projects ?? []} rail={rail} recent={recent} countsOf={countsOf}
              onOpenProject={(chosen) => openProject(chosen.id)} onOpenRemote={openRemote} onCreate={createProject} onManage={() => setManaging(true)} />
          )}
        />
        <ProjectsDialog open={managing} onOpenChange={setManaging} projects={projects ?? []} rail={rail} currentId={currentProject?.id} recent={recent} countsOf={countsOf}
          onOpenProject={(chosen) => openProject(chosen.id)} onOpenRemote={openRemote} onCreate={createProject}
          onSettings={(chosen) => navigate(`/p/${chosen.id}`)} />
        {listed || awaited ? (
          <nav ref={slide} className="nav-column" aria-label={t(listed === 'settings' ? 'settings.title' : 'shell.nav.label')} data-nav-column={listed ?? ''} {...tourAnchor('column')}>
            <PullToRefresh target={column} refreshing={refreshing} onRefresh={refresh} />
            {toggleFavorite.isError && <div className="shrink-0 px-2 pt-2"><Banner>
              <span className="block">{t('shell.favorites.error')}</span><span className="mt-1 block text-xs">{toggleFavorite.error.message}</span>
              <span className="mt-1 flex items-center gap-1"><Button variant="ghost" size="sm" onClick={() => { if (toggleFavorite.variables) toggleFavorite.mutate(toggleFavorite.variables) }}>{t('editor.retry')}</Button><IconButton size="sm" label={t('common.close')} onClick={() => toggleFavorite.reset()}><X size={14} /></IconButton></span>
            </Banner></div>}
            {awaited ? (
              <><ColumnHead title={<Skeleton className="h-4 w-28" />} /><SessionListLoading /></>
            ) : listed === 'activity' ? (
              <ActivityColumn runningBenchmarks={runningBenchmarks} waitingRuns={waitingRuns} awaiting={activity.awaiting} running={activity.running} unread={activity.unread} decisions={activity.decisions} cutSessions={cutSessions} favorites={activity.favorites} projects={projects ?? []} toggleFavorite={toggleFavorite} />
            ) : listed === 'notifications' ? (
              <NotificationsColumn />
            ) : listed === 'discussions' ? (
              <DiscussionsColumn conversations={conversations ?? []} toggleFavorite={toggleFavorite} />
            ) : listed === 'pulls' ? (
              <PullsColumn />
            ) : listed === 'settings' ? (
              <SettingsColumn />
            ) : distant ? (
              <RemoteColumn key={distant.root} location={distant} />
            ) : project ? (
              // Keyed: the filter and open archives belong to one project.
              <ProjectColumn key={project.id} project={project} rail={rail} toggleFavorite={toggleFavorite} />
            ) : projectsPending ? (
              <ProjectColumnLoading />
            ) : !projects ? (
              <LoadError retry={() => reloadProjects()} />
            ) : (
              // A dead project link must not claim there are no projects at all.
              <p className="px-4 py-4 text-sm text-ink-faint">{t(projects.length === 0 ? 'shell.projects.empty' : 'project.notFound')}</p>
            )}
            {/* One count for every project and the discussions, as the line says: where a missing one belongs is not told. */}
            {unreadable && (listed === 'discussions' || project) ? <p role="status" className="shrink-0 px-5 pt-3 pb-[max(0.75rem,var(--sg-safe-bottom))] text-xs text-ink-faint">{unreadable}</p> : null}
          </nav>
        ) : null}
      </div>
      {/* On the navigation's outer edge, outside the column so it never counts as its content. */}
      {listed || awaited ? <ColumnGrip column={column} /> : null}
    </NavChromeContext.Provider>
  )
}

/**
 * The column's edge, dragged or moved by ← →. Home and End go to its limits, Enter and a double
 * click give the first width back. Its value is written in place, like the width itself.
 */
function ColumnGrip({ column }: { column: RefObject<HTMLElement | null> }) {
  const t = useTranslate()
  const grip = useRef<HTMLDivElement>(null)
  const width = useCallback(() => column.current?.getBoundingClientRect().width ?? null, [column])
  const say = useCallback(() => {
    const now = width()
    if (now !== null) grip.current?.setAttribute('aria-valuenow', String(Math.round(now)))
  }, [width])
  // Told by the browser as it lays the page out: read here, the width would cost a layout for each render.
  useEffect(() => {
    const observer = new ResizeObserver(say)
    if (column.current) observer.observe(column.current)
    return () => observer.disconnect()
  }, [column, say])
  const { onPointerDown, onKeyDown } = resizeHandle({
    widthAt: (clientX) => clientX - (column.current?.getBoundingClientRect().left ?? 0),
    current: width,
    apply: (next, persist) => { setSidebarWidth(next, persist); say() },
  })
  const reset = () => { resetSidebarWidth(); say() }
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Home') setSidebarWidth(MIN_WIDTH, true)
    else if (event.key === 'End') setSidebarWidth(MAX_WIDTH, true)
    else if (event.key === 'Enter') reset()
    else return onKeyDown(event)
    event.preventDefault()
    say()
  }
  return (
    <div ref={grip} role="separator" aria-orientation="vertical" aria-label={t('shell.nav.resize.aria')} aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} tabIndex={0}
      onPointerDown={onPointerDown} onKeyDown={onKey} onDoubleClick={reset}
      className={cx(RESIZE_HANDLE, 'absolute inset-y-0 -right-1 z-10')} />
  )
}

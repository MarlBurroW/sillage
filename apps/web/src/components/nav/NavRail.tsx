import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { NOTIFICATION_INBOX_SIZE, type ProjectDto } from '@sillage/protocol'
import { Activity, Bell, CalendarClock, FlaskConical, Gauge, GitPullRequestArrow, LogOut, MessageSquare, Minus, MoreHorizontal, Palette, Plus, Radio, Search, Settings, SlidersHorizontal } from 'lucide-react'
import { useEffect, useState, type ComponentPropsWithRef, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { activityTone, type ActivityCounts } from '../../lib/activity'
import { useTranslate } from '../../lib/i18n'
import type { NavSpace } from '../../lib/nav-space'
import { toggleRadio, useRadio, useRadioStation } from '../../lib/radio'
import { useFeatures } from '../../lib/features'
import { PALETTE_SHORTCUT } from '../../lib/palette'
import type { RailProjects } from '../../lib/rail-projects'
import { Logo } from '../Logo'
import { QuickAppearance } from '../QuickAppearance'
import { ProjectMark } from '../ProjectMark'
import { Tooltip, TooltipProvider } from '../ui/Tooltip'
import { UpdateDot } from '../UpdateDot'
import { ContextMenu, ContextMenuItem, ContextMenuSeparator, Menu, MenuItem, MenuLabel, cx } from '../ui'
import { useNavChrome } from './chrome'
import { countsLabel, swallowNextClick, useContextMenuEnabled, useDragSensors } from './shared'
import { tourAnchor } from '../tour/anchors'
import { MoreMenu, PinnedButton, type ToolbarEntry } from '../toolbar/MoreMenu'
import { ToolbarSettings } from '../toolbar/ToolbarSettings'
import { isSupervisionSpace, supervisionTarget } from '../../lib/supervision'
import { RAIL_ENTRY_GROUP, setPinned, splitToolbar, useRailEntries, type RailEntryKey } from '../../lib/toolbars'

/** Longest fade at an end of the scrolled projects, in pixels. */
const FADE = 22

/**
 * The rail: every entry does the same thing, it selects a space. Icons carry a name and their
 * state in a tooltip, and in their accessible name for keyboard and screen-reader users.
 */
export function NavRail({ space, total, notifications, benchmarks, automations, personal, pulls, rail, countsOf, hidden, updateNotice, username, onSpace, onProjectSettings, onReorder, onSearch, onLogout, addProject }: {
  space: NavSpace | null
  /** Across every project and discussion; decisions count as awaiting. */
  total: ActivityCounts
  /** Unread messages, up to the server's cap; questions count in `total` instead. */
  notifications: number
  /** Runs waiting for the user, and benchmarks still running. */
  benchmarks: ActivityCounts
  /** Automation runs in progress, and checks awaiting approval. */
  automations: ActivityCounts
  /** Discussions held outside any project. */
  personal: ActivityCounts
  /** Pull requests awaiting the account's review. */
  pulls: number
  /** Projects shown as marks, and what adds or removes one. */
  rail: RailProjects
  countsOf: (projectId: string) => ActivityCounts
  /** State of the projects the rail does not show, carried by the entry that adds them. */
  hidden: ActivityCounts
  updateNotice: string | undefined
  /** Absent when the edition has no account to sign out of. */
  username: string | undefined
  onSpace: (space: NavSpace) => void
  onProjectSettings: (projectId: string) => void
  onReorder: (draggedId: string, overId: string) => void
  onSearch: () => void
  onLogout: () => void
  /**
   * Gives the entry that adds a project its panel. The panel is placed against the projects' zone,
   * built around the wired entry: the entry moves down with each project added, and would take
   * the panel and its rows with it.
   */
  addProject: (trigger: ReactElement, zone: (entry: ReactElement) => ReactElement) => ReactNode
}) {
  const t = useTranslate()
  const sensors = useDragSensors()
  const totalLabel = countsLabel(total, t)
  const hiddenTone = activityTone(hidden)
  const [list, ends] = useHiddenEnds(rail.kept.length, space)
  const radio = useRadio()
  const { data: station } = useRadioStation()
  const { wide, onNavigate } = useNavChrome()
  const features = useFeatures()
  const { items: railItems, save: saveRail } = useRailEntries()
  const [customizing, setCustomizing] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const supervision = supervisionTarget(features)

  const onDragEnd = (event: DragEndEvent) => {
    // Dragging ends with mouseup on the mark, causing a click: suppress it or reordering opens the project.
    swallowNextClick()
    if (event.over && event.active.id !== event.over.id) onReorder(String(event.active.id), String(event.over.id))
  }
  const entryOf = (project: ProjectDto) => ({
    project,
    counts: countsOf(project.id),
    current: space === `project:${project.id}`,
    canRemove: rail.canRemove,
    onSelect: () => onSpace(`project:${project.id}`),
    onKeep: (kept: boolean) => rail.setKept(project, kept),
    onSettings: () => onProjectSettings(project.id),
  })

  /**
   * The entries the account may keep in view or put in « More »: each as the rail shows it, and as
   * a menu row. A state worth a look follows the entry into the menu and onto its button.
   */
  // `current`: the open page is this entry's space, which « More » then marks while it holds it.
  const movable = new Map<RailEntryKey, { entry: ToolbarEntry<RailEntryKey>; tone: ReturnType<typeof activityTone>; current?: boolean; pinned: ReactElement }>()
  const dot = (tone: ReturnType<typeof activityTone>) => (tone ? <span className={cx('nav-inline-dot', `nav-tone-${tone}`)} /> : undefined)
  const personalTone = activityTone(personal)
  movable.set('discussions', {
    entry: {
      key: 'discussions', label: t('discussions.title'), icon: <MessageSquare size={16} />, run: () => onSpace('discussions'),
      pressed: space === 'discussions', indicator: dot(personalTone),
      indicatorLabel: personalTone ? `${t('discussions.title')} · ${countsLabel(personal, t)}` : undefined,
    },
    tone: personalTone,
    current: space === 'discussions',
    pinned: (
      <RailEntry data-rail-entry="discussions" label={t('discussions.title')} detail={countsLabel(personal, t) || t('shell.rail.discussionsHint')} current={space === 'discussions'} onClick={() => onSpace('discussions')} data-nav-space="discussions">
        <MessageSquare size={18} />
        {personalTone ? <span className={cx('nav-rail-dot', `nav-tone-${personalTone}`)} /> : null}
      </RailEntry>
    ),
  })
  if (features('pullRequests')) {
    const detail = pulls === 0 ? t('pulls.rail.quiet') : t(pulls > 1 ? 'pulls.rail.many' : 'pulls.rail.one', { count: pulls })
    movable.set('pulls', {
      entry: {
        key: 'pulls', label: t('pulls.title'), icon: <GitPullRequestArrow size={16} />, run: () => onSpace('pulls'),
        pressed: space === 'pulls', indicator: dot(pulls > 0 ? 'awaiting' : null),
        indicatorLabel: pulls > 0 ? `${t('pulls.title')} · ${detail}` : undefined,
      },
      tone: pulls > 0 ? 'awaiting' : null,
      current: space === 'pulls',
      pinned: (
        <RailEntry data-rail-entry="pulls" label={t('pulls.title')} detail={detail} current={space === 'pulls'} onClick={() => onSpace('pulls')} data-nav-space="pulls">
          <GitPullRequestArrow size={18} />
          {pulls > 0 ? <span className="nav-rail-badge">{pulls}</span> : null}
        </RailEntry>
      ),
    })
  }
  if (features('benchmarks')) {
    const tone = activityTone(benchmarks)
    movable.set('benchmarks', {
      entry: {
        key: 'benchmarks', label: t('benchmark.title'), icon: <FlaskConical size={16} />, run: () => onSpace('benchmarks'),
        pressed: space === 'benchmarks', indicator: dot(tone),
        indicatorLabel: tone ? `${t('benchmark.title')} · ${countsLabel(benchmarks, t)}` : undefined,
      },
      tone,
      current: space === 'benchmarks',
      pinned: (
        <RailEntry data-rail-entry="benchmarks" label={t('benchmark.title')} detail={countsLabel(benchmarks, t) || undefined} current={space === 'benchmarks'} onClick={() => onSpace('benchmarks')} data-nav-space="benchmarks">
          <FlaskConical size={18} />
          {tone ? <span className={cx('nav-rail-dot', `nav-tone-${tone}`)} /> : null}
        </RailEntry>
      ),
    })
  }
  if (features('schedules') || features('pullRequestWatch')) {
    const watchesOnly = !features('schedules')
    const tone = watchesOnly ? null : activityTone(automations)
    movable.set('automations', {
      entry: {
        key: 'automations', label: t('schedule.title'), icon: <CalendarClock size={16} />, run: () => onSpace('automations'),
        pressed: space === 'automations', indicator: dot(tone),
        indicatorLabel: tone ? `${t('schedule.title')} · ${countsLabel(automations, t)}` : undefined,
      },
      tone,
      current: space === 'automations',
      pinned: (
        <RailEntry data-rail-entry="automations" label={t('schedule.title')} detail={watchesOnly ? t('pr.watches') : countsLabel(automations, t) || t('schedule.rail.hint')} current={space === 'automations'} onClick={() => onSpace('automations')} data-nav-space="automations">
          <CalendarClock size={18} />
          {tone ? <span className={cx('nav-rail-dot', `nav-tone-${tone}`)} /> : null}
        </RailEntry>
      ),
    })
  }
  if (features('radio')) {
    // A switch rather than a space: the radio follows every page, so the entry opens no column.
    const tone = radio === 'playing' ? 'running' : radio === 'blocked' ? 'awaiting' : null
    const title = station?.title ?? t('radio.title')
    movable.set('radio', {
      entry: {
        key: 'radio', label: title, icon: <Radio size={16} className={cx(radio === 'tuning' && 'animate-pulse')} />, run: toggleRadio,
        pressed: radio !== 'off', indicator: dot(tone), indicatorLabel: tone ? `${title} · ${t(`radio.rail.${radio}`)}` : undefined,
      },
      tone,
      pinned: (
        <RailEntry data-rail-entry="radio" label={title} detail={t(`radio.rail.${radio}`)} aria-pressed={radio !== 'off'} onClick={toggleRadio} data-radio-toggle={radio}>
          <Radio size={18} className={cx(radio !== 'off' && 'text-accent', radio === 'tuning' && 'animate-pulse')} />
          {tone ? <span className={cx('nav-rail-dot', `nav-tone-${tone}`)} /> : null}
        </RailEntry>
      ),
    })
  }
  if (supervision) {
    movable.set('supervision', {
      entry: { key: 'supervision', label: t('supervision.title'), icon: <Gauge size={16} />, run: () => onSpace(supervision), pressed: isSupervisionSpace(space) },
      tone: null,
      current: isSupervisionSpace(space),
      pinned: (
        <RailEntry data-rail-entry="supervision" label={t('supervision.title')} detail={t('supervision.rail.hint')} current={isSupervisionSpace(space)} onClick={() => onSpace(supervision)} data-nav-space="supervision">
          <Gauge size={18} />
        </RailEntry>
      ),
    })
  }
  movable.set('appearance', {
    // From the menu, the panel opens beside « More », once the menu has closed.
    entry: { key: 'appearance', label: t('settings.appearance.title'), icon: <Palette size={16} />, afterClose: true, run: () => { if (!wide) onNavigate(); setAppearanceOpen(true) } },
    tone: null,
    // Like the radio, a control rather than a space: it opens a panel over the page, not a column.
    pinned: <QuickAppearance wide={wide} onLeaveDrawer={onNavigate} trigger={
      <RailEntry data-rail-entry="appearance" label={t('settings.appearance.title')} detail={t('quickAppearance.rail.detail')} data-quick-appearance><Palette size={18} /></RailEntry>
    } />,
  })
  const { shown, more } = splitToolbar(railItems, (key) => movable.has(key))
  const inside = more.map((key) => movable.get(key)!)
  const signals = inside.flatMap(({ entry }) => (entry.indicatorLabel ? [entry.indicatorLabel] : []))
  const tones = inside.map(({ tone }) => tone)
  const moreTone = tones.includes('awaiting') ? 'awaiting' : tones.includes('unread') ? 'unread' : tones.includes('running') ? 'running' : null
  const pinnedIn = (group: 'spaces' | 'tools') => shown.filter((key) => RAIL_ENTRY_GROUP[key] === group).map((key) => (
    <PinnedButton key={key} onUnpin={() => saveRail(setPinned(railItems, key, false))} onCustomize={() => setCustomizing(true)}>
      {movable.get(key)!.pinned}
    </PinnedButton>
  ))
  const railNames: Record<RailEntryKey, string> = {
    discussions: t('discussions.title'),
    pulls: t('pulls.title'),
    benchmarks: t('benchmark.title'),
    automations: t('schedule.title'),
    radio: t('radio.title'),
    supervision: t('supervision.title'),
    appearance: t('settings.appearance.title'),
  }
  const railIcons: Record<RailEntryKey, ReactNode> = {
    discussions: <MessageSquare size={18} />,
    pulls: <GitPullRequestArrow size={18} />,
    benchmarks: <FlaskConical size={18} />,
    automations: <CalendarClock size={18} />,
    radio: <Radio size={18} />,
    supervision: <Gauge size={18} />,
    appearance: <Palette size={18} />,
  }

  return (
    <TooltipProvider delayDuration={120}>
      <div className="nav-rail" data-nav-rail {...tourAnchor('rail')}>
        <span className="nav-rail-brand"><Logo size={22} className="text-accent" /></span>
        <RailEntry label={t('shell.search')} detail={PALETTE_SHORTCUT} onClick={onSearch} {...tourAnchor('palette')}><Search size={18} /></RailEntry>
        <RailEntry label={t('shell.overview.heading')} detail={totalLabel || t('shell.activity.quiet')} current={space === 'activity'} onClick={() => onSpace('activity')} data-nav-space="activity">
          <Activity size={18} />
          {total.awaiting > 0 ? <span className="nav-rail-badge">{total.awaiting}</span> : total.running > 0 ? <span className="nav-rail-dot nav-tone-running" /> : null}
        </RailEntry>
        {/* Unread as everywhere in the navigation: the orange count is for what waits on an answer. */}
        <RailEntry label={t('notifications.page.title')} detail={notifications > 0 ? t('shell.overview.unreadCount', { count: notifications >= NOTIFICATION_INBOX_SIZE ? `${NOTIFICATION_INBOX_SIZE}+` : notifications }) : t('notifications.rail.quiet')} current={space === 'notifications'} onClick={() => onSpace('notifications')} data-nav-space="notifications">
          <Bell size={18} />
          {notifications > 0 ? <span className="nav-rail-dot nav-tone-unread" /> : null}
        </RailEntry>
        {pinnedIn('spaces')}
        <span className="nav-rail-rule" />
        {addProject(
          <RailEntry label={t('shell.rail.add')} detail={hiddenTone ? t('shell.rail.hidden', { state: countsLabel(hidden, t) }) : t('shell.rail.addHint')} data-nav-add-project>
            <span className="nav-rail-add"><Plus size={16} /></span>
            {hiddenTone ? <span className={cx('nav-rail-dot', `nav-tone-${hiddenTone}`)} /> : null}
          </RailEntry>,
          (entry) => (
            <div className="nav-rail-projects">
              {/* Only the kept projects scroll: what adds one stays in reach however long the list grows. */}
              <div ref={list} className="nav-rail-projects-list" data-more-above={ends.above > 0 || undefined} data-more-below={ends.below > 0 || undefined}
                style={{ '--fade-above': `${ends.above}px`, '--fade-below': `${ends.below}px` } as CSSProperties}>
                <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd} onDragCancel={swallowNextClick}>
                  <SortableContext items={rail.kept.map((project) => project.id)} strategy={verticalListSortingStrategy}>
                    {rail.kept.map((project) => <SortableProject key={project.id} {...entryOf(project)} />)}
                  </SortableContext>
                </DndContext>
              </div>
              {rail.visiting ? <ProjectEntry key={rail.visiting.id} {...entryOf(rail.visiting)} visiting /> : null}
              {entry}
            </div>
          ),
        )}
        <span className="nav-rail-rule" />
        <div className="sidebar-utilities">
          {pinnedIn('tools')}
          <div className="relative">
            <MoreMenu side="right" align="end"
              trigger={
                <RailEntry label={t('toolbar.more')} detail={signals.length > 0 ? t('toolbar.more.signals', { items: signals.join(', ') }) : undefined}
                  current={inside.some((item) => item.current)} data-rail-more data-more-holds={more.join(' ')}>
                  <MoreHorizontal size={18} />
                  {moreTone ? <span className={cx('nav-rail-dot', `nav-tone-${moreTone}`)} /> : null}
                </RailEntry>
              }
              entries={inside.map(({ entry }) => entry)}
              nameOf={(key) => railNames[key]}
              onPin={(key) => saveRail(setPinned(railItems, key, true))}
              onCustomize={() => setCustomizing(true)}
            />
            {/* Opened from « More »: an invisible mark over that entry places the panel beside it. */}
            {shown.includes('appearance') ? null : (
              <QuickAppearance wide={wide} onLeaveDrawer={onNavigate} open={appearanceOpen} onOpenChange={setAppearanceOpen}
                trigger={<span aria-hidden="true" className="pointer-events-none absolute inset-0" />} />
            )}
          </div>
          <ToolbarSettings open={customizing} onOpenChange={setCustomizing}
            title={t('toolbar.settings.title.rail')} fixed={t('toolbar.settings.fixed.rail')}
            items={railItems.filter((item) => movable.has(item.key))}
            describe={(key) => ({ name: railNames[key], icon: railIcons[key] })}
            save={(next) => saveRail(next ? [...next, ...railItems.filter((item) => !movable.has(item.key))] : null)} />
          <RailEntry label={t('shell.settings.label')} detail={updateNotice} current={space === 'settings'} onClick={() => onSpace('settings')} data-nav-space="settings">
            <span className="relative"><Settings size={18} />{updateNotice ? <UpdateDot /> : null}</span>
          </RailEntry>
          {username ? (
            <Menu trigger={
              <RailEntry label={t('shell.account.menu')} detail={username} className="sidebar-account">
                <span className="sidebar-account-avatar">{username.slice(0, 1).toLocaleUpperCase()}</span>
              </RailEntry>
            }>
              <MenuLabel>{username}</MenuLabel><MenuItem icon={<LogOut size={14} />} onSelect={onLogout}>{t('shell.logout')}</MenuItem>
            </Menu>
          ) : null}
        </div>
      </div>
    </TooltipProvider>
  )
}

/**
 * How much each end of the list hides, capped at the fade that says so; and the open project
 * brought back into view, since a rail that scrolled it away would show no current entry at all.
 */
function useHiddenEnds(count: number, space: NavSpace | null) {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const [ends, setEnds] = useState({ above: 0, below: 0 })
  useEffect(() => {
    if (!node) return
    const measure = () => setEnds((current) => {
      const above = Math.min(FADE, Math.round(node.scrollTop))
      const below = Math.min(FADE, Math.max(0, Math.round(node.scrollHeight - node.clientHeight - node.scrollTop)))
      return current.above === above && current.below === below ? current : { above, below }
    })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    node.addEventListener('scroll', measure, { passive: true })
    return () => { observer.disconnect(); node.removeEventListener('scroll', measure) }
  }, [node, count])
  useEffect(() => {
    node?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' })
  }, [node, space])
  return [setNode, ends] as const
}

type RailEntryProps = ComponentPropsWithRef<'button'> & {
  label: string
  /** Second tooltip line, also read out: the entry's state or what it leads to. */
  detail?: string
  /** Third tooltip line, for pointer users only: a gesture the entry answers to. */
  hint?: string
  current?: boolean
}

function RailEntry({ label, detail, hint, current, className, children, ...props }: RailEntryProps) {
  // A menu or panel opened from the entry sets its state on it: the tooltip would cover what just opened.
  const open = (props as { 'data-state'?: string })['data-state'] === 'open'
  return (
    <Tooltip side="right" sideOffset={8} disabled={open || undefined} label={<><span className="block font-medium">{label}</span>{detail ? <span className="block text-ink-faint first-letter:uppercase">{detail}</span> : null}{hint ? <span className="block text-ink-faint">{hint}</span> : null}</>}>
      <button type="button" {...props} aria-label={detail ? `${label} — ${detail}` : label} aria-current={current ? 'page' : undefined} className={cx('nav-rail-item', className)}>
        {children}
      </button>
    </Tooltip>
  )
}

type ProjectEntryProps = Omit<ComponentPropsWithRef<'button'>, 'onSelect'> & {
  project: ProjectDto
  counts: ActivityCounts
  current: boolean
  /** Open without being kept in the rail: it leaves with the next space chosen. */
  visiting?: boolean
  canRemove: boolean
  onSelect: () => void
  onKeep: (kept: boolean) => void
  onSettings: () => void
}

/** A project in the rail: its mark and one state, and by right click what keeps it there or not. */
function ProjectEntry({ project, counts, current, visiting = false, canRemove, onSelect, onKeep, onSettings, className, ...props }: ProjectEntryProps) {
  const t = useTranslate()
  const contextMenu = useContextMenuEnabled()
  const tone = activityTone(counts)
  return (
    <ContextMenu disabled={!contextMenu} trigger={
      <RailEntry
        {...props}
        label={project.name}
        detail={[countsLabel(counts, t), visiting ? t('shell.rail.visiting') : null].filter(Boolean).join(' · ') || undefined}
        hint={visiting && contextMenu ? t('shell.rail.visitingHint') : undefined}
        current={current}
        onClick={onSelect}
        data-nav-space={`project:${project.id}`}
        data-nav-visiting={visiting || undefined}
        className={className}
      >
        <ProjectMark project={project} />
        {tone ? <span className={cx('nav-rail-dot', `nav-tone-${tone}`)} /> : null}
      </RailEntry>
    }>
      <ContextMenuItem icon={<SlidersHorizontal size={14} />} onSelect={onSettings}>{t('shell.project.settings')}</ContextMenuItem>
      <ContextMenuSeparator />
      {visiting
        ? <ContextMenuItem icon={<Plus size={14} />} onSelect={() => onKeep(true)}>{t('shell.rail.add')}</ContextMenuItem>
        : <ContextMenuItem icon={<Minus size={14} />} disabled={!canRemove} onSelect={() => onKeep(false)}>{t('shell.rail.remove')}</ContextMenuItem>}
    </ContextMenu>
  )
}

/** A kept project, which drag reorders. */
function SortableProject(props: ProjectEntryProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.project.id })
  return (
    <ProjectEntry
      {...props}
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      // The sortable role would announce a generic button; the entry is a navigation target first.
      role={undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx(isDragging && 'relative z-10 opacity-80')}
    />
  )
}

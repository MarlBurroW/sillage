import { DndContext, useDraggable, useDroppable } from '@dnd-kit/core'
import { NOTIFICATION_INBOX_SIZE, type ProjectDto } from '@sillage/protocol'
import { Activity, ArrowDown, ArrowUp, Bell, CalendarClock, CircleUser, FlaskConical, Gauge, GitPullRequestArrow, House, Keyboard, LogOut, MessageSquare, Minus, MoreHorizontal, Palette, Plus, Radio, Search, Settings, SlidersHorizontal } from 'lucide-react'
import { useContext, useEffect, useRef, useState, type ComponentPropsWithRef, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { activityTone, type ActivityCounts } from '../../lib/activity'
import { dragSurface } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import { isDiscussionSpace, type NavSpace } from '../../lib/nav-space'
import { toggleRadio, useRadio, useRadioStation } from '../../lib/radio'
import { useFeatures } from '../../lib/features'
import type { RailProjects } from '../../lib/rail-projects'
import { useRovingFocus } from '../../lib/roving-focus'
import { ariaKeys, setShortcutHelpOpen, shortcutKeys, type ShortcutId } from '../../lib/shortcuts'
import { Logo } from '../Logo'
import { QuickAppearance } from '../QuickAppearance'
import { RemoteProjectMark } from '../machines/RemoteProjectMark'
import { useNavModel } from './nav-model'
import { ProjectMark, projectInitials } from '../ProjectMark'
import { UpdateDot } from '../UpdateDot'
import { ContextMenu, ContextMenuItem, ContextMenuSeparator, KeyTip, Menu, MenuItem, MenuLabel, MenuSeparator, Tooltip, cx } from '../ui'
import { Carried, LandingContext, landingBeside, orderAfter, useLanding, type Landing } from './landing'
import { describeRailEntry, RAIL_ENTRY } from './rail-entries'
import { countsLabel } from './shared'
import { tourAnchor } from '../tour/anchors'
import { MoreMenu, PinnedButton, type ToolbarEntry } from '../toolbar/MoreMenu'
import { ToolbarSettings } from '../windows'
import { isSupervisionSpace, supervisionTarget } from '../../lib/supervision'
import { RAIL_ENTRY_GROUP, setPinned, splitToolbar, useRailEntries, type RailEntryKey } from '../../lib/toolbars'

/** Sillage Desktop's bar has the mark, right above this rail. macOS keeps it here: its lights take that corner. */
const markInTitleBar = () => !['darwin', undefined].includes(document.documentElement.dataset.desktopChrome)

/** Longest fade at an end of the scrolled projects, in pixels. */
const FADE = 22

/**
 * The rail: every entry does the same thing, it selects a space. Icons carry a name and their
 * state in a tooltip, and in their accessible name for keyboard and screen-reader users.
 */
export function NavRail({ space, total, notifications, benchmarks, automations, personal, pulls, rail, countsOf, hidden, updateNotice, username, home, adding, onHome, onSpace, onProjectSettings, onReorder, onSearch, onLogout, addProject }: {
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
  /** The page the logo opens is the one shown: Activity's list is beside it, and Activity is another entry. */
  home: boolean
  /** A project is being made: the list beside is still the last one's, and the place is « + ». */
  adding: boolean
  onHome: () => void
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
  const navigate = useNavigate()
  const entries = useRovingFocus({ items: '.nav-rail-item' })
  const totalLabel = countsLabel(total, t)
  const hiddenTone = activityTone(hidden)
  const { remote } = useNavModel()
  const distant = remote.projects.filter(p => p.kept || space === p.space)
  const [list, ends] = useHiddenEnds(rail.kept.length + distant.length, space)
  const radio = useRadio()
  const { data: station } = useRadioStation()
  const features = useFeatures()
  const { items: railItems, save: saveRail } = useRailEntries()
  const [customizing, setCustomizing] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const moreKey = useRef<HTMLButtonElement>(null)
  const supervision = supervisionTarget(features)

  const keptIds = rail.kept.map((project) => project.id)
  const orderOf = (id: string, at: Landing) => orderAfter(keptIds, () => null, id, at)?.order
  /** Beside the one it now follows when it went down, precedes when it went up. */
  const place = (id: string, at: Landing) => {
    const next = orderOf(id, at)
    if (!next) return
    const to = next.indexOf(id)
    onReorder(id, next[to > keptIds.indexOf(id) ? to - 1 : to + 1]!)
  }
  const { dragged, landing, context } = useLanding({
    would: (id, at) => orderOf(id, at) !== undefined,
    land: place,
    name: (id) => rail.kept.find((project) => project.id === id)?.name ?? '',
    position: (id) => keptIds.indexOf(id) + 1,
  })
  const carried = rail.kept.find((project) => project.id === dragged)
  const step = (id: string, by: -1 | 1) => {
    const at = landingBeside(keptIds, () => null, id, by)
    return at ? () => place(id, at) : null
  }
  const entryOf = (project: ProjectDto) => ({
    project,
    counts: countsOf(project.id),
    current: space === `project:${project.id}` && !adding,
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
  const discussing = isDiscussionSpace(space)
  movable.set('discussions', {
    entry: {
      key: 'discussions', label: t('discussions.title'), icon: <MessageSquare size={16} />, run: () => onSpace('discussions'),
      pressed: discussing, indicator: dot(personalTone),
      indicatorLabel: personalTone ? `${t('discussions.title')} · ${countsLabel(personal, t)}` : undefined,
    },
    tone: personalTone,
    current: discussing,
    pinned: (
      <RailEntry data-rail-entry="discussions" label={t('discussions.title')} detail={countsLabel(personal, t) || t('shell.rail.discussionsHint')} current={discussing} onClick={() => onSpace('discussions')} data-nav-space="discussions">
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
    // Named for what it is, here as in the window that arranges the rail; the station is a detail.
    const title = t('radio.title')
    const detail = [station?.title, t(`radio.rail.${radio}`)].filter(Boolean).join(' · ')
    movable.set('radio', {
      entry: {
        key: 'radio', label: title, icon: <Radio size={16} className={cx(radio === 'tuning' && 'animate-pulse')} />, run: toggleRadio,
        pressed: radio !== 'off', indicator: dot(tone), indicatorLabel: tone ? `${title} · ${t(`radio.rail.${radio}`)}` : undefined, title: detail,
      },
      tone,
      pinned: (
        <RailEntry data-rail-entry="radio" label={title} detail={detail} aria-pressed={radio !== 'off'} onClick={toggleRadio} data-radio-toggle={radio}>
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
    entry: { key: 'appearance', label: t('settings.appearance.title'), icon: <Palette size={16} />, afterClose: true, run: () => setAppearanceOpen(true) },
    tone: null,
    // Like the radio, a control rather than a space: it opens a panel over the page, not a column.
    pinned: <QuickAppearance trigger={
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
  return (
    <div ref={entries} className="nav-rail" data-nav-rail {...tourAnchor('rail')}>
      <RailEntry label={t('start.home')} detail={t('start.home.hint')} current={home} onClick={onHome} data-rail-entry="home">
        {markInTitleBar() ? <House size={18} /> : <Logo size={22} className="text-accent" />}
      </RailEntry>
      <RailEntry label={t('shell.search')} keys="palette" onClick={onSearch} {...tourAnchor('palette')}><Search size={18} /></RailEntry>
      <RailEntry label={t('shell.overview.heading')} detail={totalLabel || t('shell.activity.quiet')} hint={<KeyTip label={t('shortcuts.nextWaiting')} shortcut={shortcutKeys('nextWaiting')} />}
        current={space === 'activity' && !home} aria-keyshortcuts={ariaKeys('nextWaiting')} onClick={() => onSpace('activity')} data-nav-space="activity">
        <Activity size={18} />
        {total.awaiting > 0 ? <span className="nav-rail-badge">{total.awaiting}</span> : total.running > 0 ? <span className="nav-rail-dot nav-tone-running" /> : null}
      </RailEntry>
      {/* Unread as everywhere in the navigation: the orange count is for what waits on an answer. */}
      <RailEntry label={t('notifications.page.title')} detail={notifications > 0 ? t(notifications === 1 ? 'shell.overview.unreadCount.one' : 'shell.overview.unreadCount', { count: notifications >= NOTIFICATION_INBOX_SIZE ? `${NOTIFICATION_INBOX_SIZE}+` : notifications }) : t('notifications.rail.quiet')} current={space === 'notifications'} onClick={() => onSpace('notifications')} data-nav-space="notifications">
        <Bell size={18} />
        {notifications > 0 ? <span className="nav-rail-dot nav-tone-unread" /> : null}
      </RailEntry>
      {pinnedIn('spaces')}
      <span className="nav-rail-rule" />
      {addProject(
        <RailEntry label={t('shell.rail.add')} detail={hiddenTone ? t('shell.rail.hidden', { state: countsLabel(hidden, t) }) : t('shell.rail.addHint')} current={adding} data-nav-add-project>
          <span className="nav-rail-add"><Plus size={16} /></span>
          {hiddenTone ? <span className={cx('nav-rail-dot', `nav-tone-${hiddenTone}`)} /> : null}
        </RailEntry>,
        (entry) => (
          <div ref={dragSurface} className="nav-rail-projects">
            {/* Only the kept projects scroll: what adds one stays in reach however long the list grows. */}
            <div ref={list} className="nav-rail-projects-list" data-more-above={ends.above > 0 || undefined} data-more-below={ends.below > 0 || undefined}
              style={{ '--fade-above': `${ends.above}px`, '--fade-below': `${ends.below}px` } as CSSProperties}>
              <LandingContext value={{ dragged, landing }}>
                <DndContext {...context}>
                  {rail.kept.map((project) => <KeptProject key={project.id} {...entryOf(project)} up={step(project.id, -1)} down={step(project.id, 1)} />)}
                  <Carried>{carried ? <span className="nav-rail-item nav-carried"><ProjectMark project={carried} /></span> : null}</Carried>
                </DndContext>
              </LandingContext>
              {distant.length && rail.kept.length ? <span className="nav-rail-rule" aria-hidden /> : null}
              {distant.map(project => {
                const tone = activityTone(project.counts)
                const machine = t('machines.on', { machine: project.link.name })
                return <ContextMenu key={project.root} title={t('machines.projectOn', { name: project.name, machine: project.link.name })} trigger={
                  <RailEntry label={project.name} initials detail={[machine, countsLabel(project.counts, t)].filter(Boolean).join(' · ')}
                    current={space === project.space} data-nav-space={project.space} data-nav-visiting={!project.kept || undefined}
                    onClick={() => onSpace(project.space)}>
                    <RemoteProjectMark project={project} />
                    {tone ? <span className={cx('nav-rail-dot', `nav-tone-${tone}`)} /> : null}
                  </RailEntry>
                }>
                  <ContextMenuItem icon={project.kept ? <Minus size={14} /> : <Plus size={14} />} onSelect={project.toggle}>
                    {t(project.kept ? 'shell.rail.remove' : 'shell.rail.add')}
                  </ContextMenuItem>
                </ContextMenu>
              })}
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
                ref={moreKey} current={inside.some((item) => item.current)} data-rail-more data-more-holds={more.join(' ')}>
                <MoreHorizontal size={18} />
                {moreTone ? <span className={cx('nav-rail-dot', `nav-tone-${moreTone}`)} /> : null}
              </RailEntry>
            }
            entries={inside.map(({ entry }) => entry)}
            nameOf={(key) => t(RAIL_ENTRY[key].name)}
            onPin={(key) => saveRail(setPinned(railItems, key, true))}
            onCustomize={() => setCustomizing(true)}
          />
          {/* Opened from « More »: an invisible mark over that entry places the panel beside it. */}
          {shown.includes('appearance') ? null : (
            <QuickAppearance open={appearanceOpen} onOpenChange={setAppearanceOpen} opener={moreKey}
              trigger={<span aria-hidden="true" className="pointer-events-none absolute inset-0" />} />
          )}
        </div>
        <ToolbarSettings open={customizing} onOpenChange={setCustomizing}
          title={t('toolbar.settings.title.rail')} fixed={t('toolbar.settings.fixed.rail')}
          items={railItems.filter((item) => movable.has(item.key))}
          describe={describeRailEntry}
          save={(next) => saveRail(next ? [...next, ...railItems.filter((item) => !movable.has(item.key))] : null)} />
        <RailEntry label={t('settings.title')} detail={updateNotice} keys="settings" current={space === 'settings'} onClick={() => onSpace('settings')} data-nav-space="settings">
          <span className="relative"><Settings size={18} />{updateNotice ? <UpdateDot /> : null}</span>
        </RailEntry>
        {username ? (
          <Menu side="right" trigger={
            <RailEntry label={t('shell.account.menu')} detail={username} className="sidebar-account">
              <span className="sidebar-account-avatar">{username.slice(0, 1).toLocaleUpperCase()}</span>
            </RailEntry>
          }>
            <MenuLabel>{username}</MenuLabel>
            <MenuItem icon={<CircleUser size={14} />} onSelect={() => navigate('/settings/compte')}>{t('settings.section.account')}</MenuItem>
            <MenuItem icon={<Keyboard size={14} />} shortcut={shortcutKeys('help')} onSelect={() => setShortcutHelpOpen(true)}>{t('shortcuts.title')}</MenuItem>
            <MenuSeparator />
            <MenuItem icon={<LogOut size={14} />} onSelect={onLogout}>{t('shell.logout')}</MenuItem>
          </Menu>
        ) : null}
      </div>
    </div>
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
  /** Voice control can also target the letters shown in place of a project logo. */
  initials?: boolean
  /** Second tooltip line, also read out: the entry's state or what it leads to. */
  detail?: string
  /** The keys that do the same, beside its name. */
  keys?: ShortcutId
  /** Third tooltip line, for pointer users only: a gesture or a key the entry answers to. */
  hint?: ReactNode
  current?: boolean
}

function RailEntry({ label, initials, detail, keys, hint, current, className, children, ...props }: RailEntryProps) {
  const mark = initials ? projectInitials(label) : null
  const spoken = mark && !label.toLocaleUpperCase().includes(mark) ? [mark, detail].filter(Boolean).join(' · ') : detail
  // A menu or panel opened from the entry sets its state on it: the tooltip would cover what just opened.
  const open = (props as { 'data-state'?: string })['data-state'] === 'open'
  return (
    <Tooltip side="right" sideOffset={8} disabled={open || undefined} label={<><span className="block font-medium"><KeyTip label={label} shortcut={keys && shortcutKeys(keys)} /></span>{detail ? <span className="block text-ink-faint first-letter:uppercase">{detail}</span> : null}{hint ? <span className="block text-ink-faint">{hint}</span> : null}</>}>
      <button type="button" aria-keyshortcuts={keys && ariaKeys(keys)} {...props} aria-label={spoken ? `${label} — ${spoken}` : label} aria-current={current ? 'page' : undefined} className={cx('nav-rail-item', className)}>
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
  /** One step in the rail, for who does not drag it: null at the end of it, absent where it has no place yet. */
  up?: (() => void) | null
  down?: (() => void) | null
  onSelect: () => void
  onKeep: (kept: boolean) => void
  onSettings: () => void
}

/** A project in the rail: its mark and one state, and by right click or a held finger what keeps it there or not. */
function ProjectEntry({ project, counts, current, visiting = false, canRemove, up, down, onSelect, onKeep, onSettings, className, ...props }: ProjectEntryProps) {
  const t = useTranslate()
  const tone = activityTone(counts)
  return (
    <ContextMenu title={project.name} trigger={
      <RailEntry
        {...props}
        label={project.name}
        initials={!project.image}
        detail={[countsLabel(counts, t), visiting ? t('shell.rail.visiting') : null].filter(Boolean).join(' · ') || undefined}
        hint={visiting ? t('shell.rail.visitingHint') : undefined}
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
      {visiting ? null : <>
        <ContextMenuItem icon={<ArrowUp size={14} />} disabled={!up} onSelect={() => up?.()}>{t('shell.topics.up')}</ContextMenuItem>
        <ContextMenuItem icon={<ArrowDown size={14} />} disabled={!down} onSelect={() => down?.()}>{t('shell.topics.down')}</ContextMenuItem>
        <ContextMenuSeparator />
      </>}
      {visiting
        ? <ContextMenuItem icon={<Plus size={14} />} onSelect={() => onKeep(true)}>{t('shell.rail.add')}</ContextMenuItem>
        : <ContextMenuItem icon={<Minus size={14} />} disabled={!canRemove} onSelect={() => onKeep(false)}>{t('shell.rail.remove')}</ContextMenuItem>}
    </ContextMenu>
  )
}

/** A kept project, which drag reorders. */
function KeptProject(props: ProjectEntryProps) {
  const { id } = props.project
  const { dragged, landing } = useContext(LandingContext)
  const { listeners, setNodeRef: carry } = useDraggable({ id })
  const { setNodeRef: receive } = useDroppable({ id })
  const entry = (node: HTMLElement | null) => { carry(node); receive(node) }
  return <ProjectEntry {...props} ref={entry} {...listeners} data-sortable="" data-moving={dragged === id ? '' : undefined} data-land={landing?.id === id ? landing.side : undefined} />
}

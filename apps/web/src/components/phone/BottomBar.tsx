import { newConversationPath } from '@sillage/protocol'
import { Activity, Bell, Ellipsis, Folder, FolderPlus, MessageSquare, MessageSquarePlus } from 'lucide-react'
import { useCallback, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, type Location } from 'react-router-dom'
import { opensHere } from '../../lib/activity'
import { useCliUpdateNotice } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import { canStartRemote } from '../../lib/machine-draft'
import { useMachineActivity } from '../../lib/machines'
import { remoteLocation, type RemoteLocation } from '../../lib/remote-path'
import { projectOfSpace, routeSpace } from '../../lib/nav-space'
import { useRootTab } from '../../lib/phone-nav'
import { useRadio } from '../../lib/radio'
import { scrollToTop, SCROLLS } from '../../lib/scroll-to-top'
import { useUpdateNotice } from '../../lib/system'
import { splitToolbar, useRailEntries } from '../../lib/toolbars'
import { useNavModel } from '../nav/nav-model'
import { ContextMenu, ContextMenuItem } from '../ui'
import { CountDot } from '../ui/feedback'
import { RoundButton } from '../ui/RoundButton'
import { Tooltip } from '../ui/Tooltip'
import { QuickAppearance } from '../QuickAppearance'
import { tourAnchor } from '../tour/anchors'
import { usePhoneEntries, type PhoneEntry } from './entries'
import { MoreSheet } from './MoreSheet'
import { useCurrentProjectPath } from './current-project'

/** The narrowest a tab gets: a finger's width. */
const TAB_PX = 44
/** What the bar takes beside its tabs: margins, the round button and the gap before it, its own padding. */
const AROUND_PX = 24 + 56 + 10 + 9
/** On a phone held sideways, the bar stays under the thumbs instead of stretching from edge to edge. */
const WIDEST_PX = 480

const onResize = (listener: () => void) => {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}
/** How many tabs fit, « Projects », « Activity », « Notifications » and « More » included. */
const tabsThatFit = () => Math.floor((Math.min(window.innerWidth, WIDEST_PX) - AROUND_PX) / TAB_PX)

/**
 * A phone's navigation: the spaces one tap away, the others in « More », and the one thing one
 * comes to do beside them. Only under the root of a space (lib/back-target.ts): a page opened from
 * there has the whole screen, and a way back.
 */
export function BottomBar() {
  const t = useTranslate()
  const location = useLocation()
  const { pathname, search } = location
  const { total, notifications, remoteTab } = useNavModel()
  const project = useCurrentProjectPath()
  const navigate = useNavigate()
  const toRoot = useRootTab()
  const space = routeSpace(pathname)
  const [moreOpen, setMoreOpen] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  // A browser that wants a tap in the player itself (iOS) shows it above the bar: not under a sheet.
  const radio = useRadio()
  const [heard, setHeard] = useState(radio)
  if (radio !== heard) {
    setHeard(radio)
    if (radio === 'blocked') setMoreOpen(false)
  }
  const openAppearance = useCallback(() => setAppearanceOpen(true), [])
  const entries = usePhoneEntries(space, openAppearance)
  const { items } = useRailEntries()
  const fit = useSyncExternalStore(onResize, tabsThatFit)
  const { shown, more } = splitToolbar(items, (key) => entries.has(key), fit - 4)
  const inside = more.map((key) => entries.get(key)!)
  const appUpdate = useUpdateNotice()
  const cliUpdate = useCliUpdateNotice()

  /** The tab tapped last, until its page is there: that one is lit, and is the one a second tap means. */
  const [asked, setAsked] = useState<{ tab: string; from: Location } | null>(null)
  const isCurrent = (tab: string, current: boolean) => (asked?.from === location ? asked.tab === tab : current)
  const remote = remoteLocation(pathname)
  const onProjects = !space || projectOfSpace(space) !== null || !!remote?.projectId
  /** Again on the tab one is on: up to the top of its list first, then its root as it opens. */
  const select = (tab: string, to: string, current: boolean) => {
    if (!current) {
      setAsked({ tab, from: location })
      return toRoot(to)
    }
    const list = listOnScreen()
    if (list && list.scrollTop > 1) return scrollToTop(list)
    if (pathname + search !== to) toRoot(to)
  }

  const inMore = space === 'settings' || inside.some((entry) => entry.current)
  const waitingInside = inside.reduce((sum, entry) => sum + entry.waiting, 0)
  const discussing = space === 'discussions'

  return (
    <>
      <div className="bottom-bar" data-bottom-bar-root>
        <nav className="phone-tabs pill-surface glass" aria-label={t('shell.nav.label')} {...tourAnchor('rail')}>
          <Tab name="projects" label={t('phoneNav.projects')} to={remote?.projectId ? remote.root : remoteTab ?? project.sessions} current={isCurrent('projects', onProjects)} onSelect={select} icon={<Folder aria-hidden />} />
          <Tab name="activity" label={t('shell.overview.heading')} to="/wall" current={isCurrent('activity', space === 'activity')} onSelect={select} icon={<Activity aria-hidden />}
            waiting={total.awaiting} />
          <Tab name="notifications" label={t('notifications.page.title')} to="/notifications" current={isCurrent('notifications', space === 'notifications')} onSelect={select} icon={<Bell aria-hidden />}
            waiting={notifications} state={notifications > 0 ? t(notifications === 1 ? 'shell.overview.unreadCount.one' : 'shell.overview.unreadCount', { count: notifications }) : undefined} />
          {shown.map((key) => {
            const entry = entries.get(key)!
            return <Tab key={key} name={key} label={entry.label} to={entry.to} act={entry.act} current={isCurrent(key, entry.current)} onSelect={select} icon={entry.icon}
              waiting={entry.waiting} tone={entry.tone} state={entry.state} />
          })}
          <Tab name="more" label={t('toolbar.more')} act={() => setMoreOpen(true)} icon={<Ellipsis aria-hidden />} opens
            // It holds the space on screen: a bar with nothing lit would say one is nowhere.
            current={isCurrent('more', inMore)}
            waiting={waitingInside} tone={inside.some((entry) => entry.tone === 'unread') || appUpdate || cliUpdate ? 'unread' : null}
            state={appUpdate || cliUpdate ? t('about.badge.updateAvailable') : undefined} />
        </nav>
        {remote ? <RemoteNewButton location={remote} /> : <ContextMenu title={t('phoneNav.new')} trigger={
          <RoundButton label={t(discussing ? 'discussions.new' : 'draft.title')} to={newConversationPath(discussing ? null : project.id)} data-new-conversation="" />
        }>
          {project.id ? <ContextMenuItem icon={<MessageSquarePlus size={14} />} onSelect={() => navigate(newConversationPath(project.id))}>{t('draft.title')}</ContextMenuItem> : null}
          <ContextMenuItem icon={<MessageSquare size={14} />} onSelect={() => navigate(newConversationPath(null))}>{t('discussions.new')}</ContextMenuItem>
          <ContextMenuItem icon={<FolderPlus size={14} />} onSelect={() => navigate('/projects/new')}>{t('projects.create.title')}</ContextMenuItem>
        </ContextMenu>}
      </div>
      <MoreSheet open={moreOpen} onOpenChange={setMoreOpen} entries={inside} space={space} onSelect={(to, current) => select('more', to, current)} />
      <QuickAppearance open={appearanceOpen} onOpenChange={setAppearanceOpen} trigger={<span hidden />} />
    </>
  )
}

/** The list the reader sees: some pages keep a second one out of sight. */
function listOnScreen(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('main :is(' + SCROLLS + ')')].find((list) => list.getClientRects().length > 0)
}

function Tab({ name, label, to, act, opens = false, current, icon, waiting = 0, tone = null, state, onSelect }: {
  name: string
  label: string
  to?: string
  act?: () => void
  /** It opens a sheet. */
  opens?: boolean
  current: boolean
  icon: ReactNode
  waiting?: number
  tone?: PhoneEntry['tone']
  state?: string
  /** For one with an address. */
  onSelect?: (tab: string, to: string, current: boolean) => void
}) {
  const t = useTranslate()
  const said = state ?? (waiting > 0 ? t('shell.overview.awaitingCount', { count: waiting }) : undefined)
  const props = {
    'aria-label': said ? `${label} · ${said}` : label,
    'aria-current': current ? 'page' as const : undefined,
    'data-tab': name,
    className: 'phone-tab',
  }
  const content = <>
    {icon}
    {waiting > 0 ? <CountDot count={waiting} className="phone-tab-count" /> : tone ? <i aria-hidden className="phone-tab-dot" data-tone={tone} /> : null}
  </>
  return (
    <Tooltip label={label}>
      {to
        ? <Link {...props} to={to} replace onClick={(event) => {
            if (!opensHere(event)) return
            event.preventDefault()
            onSelect?.(name, to, current)
          }}>{content}</Link>
        : <button {...props} type="button" onClick={act} aria-haspopup={opens ? 'dialog' : undefined}>{content}</button>}
    </Tooltip>
  )
}

function RemoteNewButton({ location }: { location: RemoteLocation }) {
  const t = useTranslate()
  const { data, error } = useMachineActivity(location.linkId, location.projectId)
  if (error || !location.projectId || !canStartRemote(data, location.projectId)) return null
  return <RoundButton label={t('machines.new')} to={location.root + '/new'} data-new-conversation="" />
}

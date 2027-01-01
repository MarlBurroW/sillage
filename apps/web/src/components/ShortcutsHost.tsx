import { useQueryClient } from '@tanstack/react-query'
import { conversationPath, newConversationPath, type MachineActivity } from '@sillage/protocol'
import { useEffect, useMemo, useRef } from 'react'
import { useMatch, useNavigate } from 'react-router-dom'
import { activitySectionIds, showOverWall } from '../lib/activity'
import { showNavColumn } from '../lib/column-slide'
import { focusComposer } from '../lib/composer-focus'
import { useTranslate } from '../lib/i18n'
import { APPLE_KEYS, ownsKeys, typing } from '../lib/keys'
import { canStartRemote } from '../lib/machine-draft'
import { machineSessionsKey } from '../lib/machines'
import { remoteLocation } from '../lib/remote-path'
import { isPanelOpen, setPanelOpen } from '../lib/panel'
import { answers, isShortcutHelpOpen, layerOpen, pressed, setShortcutHelpOpen, useWaitingQueue, windowOpen } from '../lib/shortcuts'
import { isNavColumnFolded } from '../lib/sidebar'
import { pushToast, sessionOnScreen } from '../lib/toasts'
import { useNavModel } from './nav/nav-model'
import { closeTooltips } from './ui/Tooltip'

/** Long enough to read a line. */
const SAID_MS = 4000

/** The entry before or after the current one; from none, the first or the last. */
function neighbor<T>(entries: T[], current: number, step: 1 | -1): T | undefined {
  return entries[current === -1 ? (step === 1 ? 0 : entries.length - 1) : current + step]
}

/**
 * Go to the session listed before or after the open one, as the column shows it: its order, its
 * filter, Activity's grouping. The row's own link is followed, since it alone knows where it leads:
 * a page of its own, or the foreground of the wall. With the column folded, the project's followed
 * sessions in server order, which is the column's.
 */
function stepSession(step: 1 | -1, followed: string[], navigate: (path: string) => void): boolean {
  const listed = [...document.querySelectorAll<HTMLAnchorElement>('[data-nav-column] [data-sidebar-session] a')]
  if (listed.length > 0) {
    // Activity can list a session twice, waiting and unread: stepping onto the second row would
    // then start again from the first.
    const links = listed.filter((entry, index) => listed.findIndex((other) => other.href === entry.href) === index)
    // Found from the address rather than from the marked row, which a key held down outruns.
    const tile = (search: string) => new URLSearchParams(search).get('tile')
    const link = neighbor(links, links.findIndex((entry) => entry.pathname === location.pathname && tile(entry.search) === tile(location.search)), step)
    link?.click()
    return link !== undefined
  }
  const path = neighbor(followed, followed.indexOf(location.pathname), step)
  if (path) navigate(path)
  return path !== undefined
}

/**
 * ⇧F10 where no system sends the event it stands for: every other one turns it into the right click
 * of what has the focus. The menu opens on the line rather than at its far end.
 */
function openMenuOf(node: Element | null): boolean {
  if (!node || node === document.body) return false
  const { left, top, width, height } = node.getBoundingClientRect()
  return !node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, view: window, button: 2, clientX: left + Math.min(width / 2, 24), clientY: top + height / 2 }))
}

/**
 * Answers the shortcuts that work anywhere (lib/shortcuts.ts). Mounted once, by the shell; a page
 * answers its own. F6 has its own listener: it also has to hear a terminal's (lib/frame-focus.ts).
 */
export function ShortcutsHost({ column, panel, searchOpen, onSearch }: {
  /** The space on the screen has a list, folded or not. */
  column: boolean
  /** The page on the screen has a panel, whatever it shows of it so far. */
  panel: boolean
  searchOpen: boolean
  onSearch: (open: boolean) => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const client = useQueryClient()
  const projectId = useMatch('/p/:projectId/*')?.params.projectId
  const { activity, conversations, linked } = useNavModel()
  // Those whose question is on their page come first: a decision is answered in a window of its own, and
  // the session it came from shows nothing that waits. Then the order Activity lists them in. A run of an
  // automation may have no page: only what has one counts.
  const queue = useMemo(() => {
    const known = new Set(conversations?.map((entry) => entry.id))
    for (const row of linked) known.add(row.id)
    const asking = activity.awaiting.map((entry) => entry.conversation.id)
    return [...new Set([...asking, ...activitySectionIds(activity, 'awaiting'), ...activitySectionIds(activity, 'unread')])].filter((id) => known.has(id))
  }, [activity, conversations, linked])
  const nextWaiting = useWaitingQueue(queue)
  // Read at key time: the listener stays attached across renders.
  const state = { column, panel, searchOpen, onSearch, projectId, conversations, linked, nextWaiting, navigate, t }
  const latest = useRef(state)
  latest.current = state

  useEffect(() => {
    const goToWaiting = () => {
      const { conversations, linked, nextWaiting, navigate, t } = latest.current
      const id = nextWaiting(sessionOnScreen(location.pathname, location.search))
      const conversation = conversations?.find((entry) => entry.id === id) ?? linked.find(row => row.id === id)
      if (!conversation) pushToast({ kind: 'said', about: 'waiting', text: t('shortcuts.nothingWaits') }, { ttlMs: SAID_MS })
      // Over the wall one stays on the wall, as its own cards do.
      else if (location.pathname === '/wall') showOverWall(conversation.id, navigate)
      else void navigate('remote' in conversation ? conversation.path : conversationPath(conversation))
    }
    /** Whether the key was for one of them. */
    const answer = (event: KeyboardEvent): boolean => {
      const { column, panel, searchOpen, onSearch, projectId, conversations, navigate } = latest.current
      if (pressed(event, 'palette')) {
        // Its own key closes it. An editor has no use for this one, which the browser would take for its address bar.
        if (searchOpen || (!windowOpen() && !event.isComposing && !(event.target instanceof Element && event.target.closest('.xterm')))) {
          onSearch(!searchOpen)
          return true
        }
        return windowOpen()
      }
      // Under a window it does nothing, and the browser must not open its downloads either.
      if (pressed(event, 'nextWaiting') && windowOpen()) return true
      if (answers(event, 'nextWaiting')) {
        goToWaiting()
        return true
      }
      const remote = remoteLocation(location.pathname)
      if (answers(event, 'newConversation')) {
        if (remote) {
          const state = client.getQueryState<MachineActivity>(machineSessionsKey(remote.linkId, remote.projectId))
          if (state?.status === 'success' && canStartRemote(state.data, remote.projectId)) void navigate(remote.root + '/new')
          return true
        }
        void navigate(newConversationPath(projectId ?? null))
        return true
      }
      if (answers(event, 'stepSession')) {
        if (remote) {
          const list = client.getQueryData<MachineActivity>(machineSessionsKey(remote.linkId, remote.projectId))
          return stepSession(event.key === 'ArrowDown' ? 1 : -1,
            (list?.sessions ?? []).map(row => remote.root + '/c/' + row.id), path => void navigate(path))
        }
        const followed = (conversations ?? [])
          .filter((entry) => (entry.projectId ?? undefined) === projectId && !entry.archivedAt && !entry.scheduleId)
          .map((entry) => conversationPath(entry))
        return stepSession(event.key === 'ArrowDown' ? 1 : -1, followed, (path) => void navigate(path))
      }
      if (answers(event, 'togglePanel')) {
        // Any other page that has one shows its toggle in its bar (`PageBar panel`), or the panel itself.
        const there = panel || document.querySelector('[data-panel-toggle], [data-panel="workspace"]') !== null
        if (there) setPanelOpen(!isPanelOpen())
        return there
      }
      if (answers(event, 'toggleColumn')) {
        if (column) showNavColumn(isNavColumnFolded())
        return column
      }
      if (answers(event, 'settings')) {
        void navigate('/settings')
        return true
      }
      if (answers(event, 'focusComposer')) return focusComposer(document.body, { touch: true })
      if (answers(event, 'help')) {
        setShortcutHelpOpen(true)
        return true
      }
      if (pressed(event, 'help') && isShortcutHelpOpen() && !typing(event.target)) {
        setShortcutHelpOpen(false)
        return true
      }
      return APPLE_KEYS && pressed(event, 'openMenu') && !ownsKeys(event.target) && openMenuOf(document.activeElement)
    }
    const onKeyDown = (event: KeyboardEvent) => { if (!event.defaultPrevented && answer(event)) event.preventDefault() }
    // A tooltip left open by a mouse at rest would take the Escape meant for what is under it. That of
    // the focused control keeps its own: nobody else has a way to put it away without leaving it.
    const beforeAll = (event: KeyboardEvent) => { if (event.key === 'Escape' && !layerOpen() && !document.activeElement?.matches('[data-state=instant-open]')) closeTooltips() }
    window.addEventListener('keydown', beforeAll, { capture: true })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', beforeAll, { capture: true })
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [client])
  return null
}

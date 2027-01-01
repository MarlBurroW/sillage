import { evaluateSessionQuery, type SessionFacts, type SessionView } from '@sillage/protocol'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { activitySectionIds, activitySectionOf, ACTIVITY_SECTIONS, type ActivitySession, type ActivitySection } from '../../lib/activity'
import { useAllConversations } from '../../lib/conversations'
import { useRefreshLists } from '../../lib/conversation-status'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { bare, digitOf, typing } from '../../lib/keys'
import { useNow } from '../../lib/now'
import { setPanelOverlay } from '../../lib/panel'
import { restWithin } from '../../lib/quiet-animations'
import { MAX_WALL_TILES, useWallSources } from '../../lib/session-wall'
import { newViewId, shadowedBySection, useDismissed, useSaveSessionViews, useSessionViews, viewName } from '../../lib/session-views'
import { placeTiles, wallLayout, type WallLayoutMode, type WallPlacement } from '../../lib/wall-layout'
import { queryKeys } from '../../lib/query-keys'
import { useHeard } from '../../lib/use-answered'
import { useNavModel } from '../nav/nav-model'
import { useMachineDirectory } from '../../lib/machine-follow'
import { remoteSession } from '../../lib/remote-path'
import { describeQuery } from './describe-query'
import { isAhead, isMoving, useWallSession } from './use-wall-session'
import { UNDER_WAY_MS } from './window-motion'

export const LAYOUTS: WallLayoutMode[] = ['auto', '2', '3', '4']
const SECTION_LAYOUT_KEY = 'sillage.wall.sectionLayout'

/** What says that a session waits besides the session itself, each in its own answer: tiles keep their first place, so it is given once these are known. */
const WAITS = [queryKeys.decisions.byStatus('pending'), queryKeys.benchmarks.root(), queryKeys.restartResumes.mine()]

/** The live wall first, then Activity's lists in their order. */
const SECTION_TABS: readonly (ActivitySection | null)[] = [null, ...ACTIVITY_SECTIONS]
const SECTION_LABELS: Record<ActivitySection | 'live', MessageKey> = {
  live: 'wall.section.live',
  awaiting: 'shell.activity.awaiting',
  running: 'shell.activity.running',
  unread: 'shell.activity.unread',
  favorites: 'shell.favorites.heading',
}
/** What a section asks, as a query: where a new view starts from. */
const SECTION_QUERIES: Record<ActivitySection | 'live', string> = {
  live: 'is:attention,running',
  awaiting: 'is:attention',
  running: 'is:running',
  unread: 'is:unread',
  favorites: 'is:favorite',
}

/** One way to fill the wall: a section of Activity, or a view the account saved. */
export interface WallTab {
  /** `section:…` or `view:…`: what `openTab` takes. */
  value: string
  label: string
  count: number
  /** One of its sessions waits for the reader, wherever it shows. */
  attention: boolean
  /** The query on screen is no longer the one the view was saved with. */
  modified: boolean
  /** The first saved view: another kind of tab starts here. */
  divided: boolean
  data: Record<`data-${string}`, string>
}

/**
 * Everything the wall knows and does, whatever draws it: which sessions it holds and where, what the
 * tabs count, the views and their queries, the windows in front of it. The sessions of Activity's
 * list, working side by side: the list's sections choose the tiles, so nothing has to be typed. Saved
 * views are the advanced way in: a GitHub-style query whose text is the only source of truth,
 * rewritten by the filter buttons.
 *
 * `gap` is what the grid leaves between two tiles, `inset` what its scroller keeps around it.
 */
export function useWall({ gap, inset = 0, openPage }: {
  gap: number
  inset?: number
  /** Where a tile leads when not over the wall: a session fills a phone's screen, as a page of its own. */
  openPage?: (conversation: ActivitySession) => void
}) {
  const t = useTranslate()
  const [params, setParams] = useSearchParams()
  const { views } = useSessionViews()
  const { mutate: saveViews } = useSaveSessionViews()
  const view = views.find((entry) => entry.id === params.get('view')) ?? null
  const section = view ? null : activitySectionOf(params)
  // Built-in views a section already answers are not offered twice; a link to one still opens it.
  const tabViews = views.filter((entry) => entry.id === view?.id || !shadowedBySection(entry))
  const urlQuery = params.get('q') ?? view?.query ?? ''
  // The field keeps its own state: the URL updates asynchronously, and a controlled input fed by it
  // would drop keystrokes. The URL follows, and wins when changed elsewhere (tabs, palette, back).
  const [query, setQueryState] = useState(urlQuery)
  const [lastUrl, setLastUrl] = useState(urlQuery)
  const written = useRef(urlQuery)
  // Adopted during render, not in an effect: a view switch must not show one frame of the
  // previous view's tiles.
  if (urlQuery !== lastUrl) {
    setLastUrl(urlQuery)
    if (urlQuery !== written.current) setQueryState(urlQuery)
  }
  // After the commit, never during render: a navigation renders in a transition that an urgent
  // update can discard, and a ref moved by the discarded pass would make the retry skip adopting.
  useEffect(() => { written.current = query }, [query])
  const modified = view !== null && query !== view.query

  const setQuery = useCallback((next: string) => {
    setQueryState(next)
    written.current = next
    setParams((current) => {
      const updated = new URLSearchParams(current)
      if (view && next === view.query) updated.delete('q')
      else updated.set('q', next)
      return updated
    }, { replace: true })
  }, [setParams, view])
  const updateView = useCallback((id: string, patch: Partial<SessionView>) => {
    saveViews(views.map((entry) => entry.id === id ? { ...entry, ...patch } : entry))
  }, [saveViews, views])

  const now = useNow()
  const list = useAllConversations()
  const { activity: all, linked, remote } = useNavModel()
  const directory = useMachineDirectory(remote.sources, linked, view ? 'wall' : undefined)
  const { facts: rawFacts, conversations, projects, loading: listing } = useWallSources(
    now, view ? directory.rows : linked, tabViews.map((entry) => entry.id === view?.id ? query : entry.query),
  )
  const projectList = useMemo(() => [...projects.values()], [projects])
  // Where a tile is a page of its own, a benchmark's run is answered from its benchmark.
  const paged = openPage !== undefined
  const heard = useHeard(WAITS)
  const unheard = !heard && !paged && (view !== null || section === null || section === 'awaiting')
  const loading = listing || unheard
  const followed = useMemo(() => paged ? { ...all, waitingRuns: [] } : all, [all, paged])
  const decisions = useMemo(() => new Map(followed.decisions.map((decision) => [decision.conversationId, decision])), [followed.decisions])
  /** Benchmark runs that wait for an answer, by the conversation that holds it. */
  const waitingRuns = useMemo(() => new Map(followed.waitingRuns.map((entry) => [entry.run.conversationId, entry])), [followed.waitingRuns])
  // A pending decision waits on the user like a permission does.
  const facts = useMemo(() => rawFacts.map((fact): SessionFacts => decisions.has(fact.id) && fact.state !== 'attention' ? { ...fact, state: 'attention' } : fact), [rawFacts, decisions])
  const factsById = useMemo(() => new Map(facts.map((fact) => [fact.id, fact])), [facts])
  const sectionIds = (key: ActivitySection | null) => activitySectionIds(followed, key).filter((id) => factsById.has(id))
  const result = useMemo(() => {
    if (view) return evaluateSessionQuery(query, facts, now)
    // A section shows exactly the rows of the list beside it, in their order.
    const ids = activitySectionIds(followed, section).filter((id) => factsById.has(id))
    return { ids, total: ids.length, tokens: [] }
  }, [view, query, facts, now, followed, section, factsById])

  const { windows, open: openOver, arrived, close, left } = useWallSession()
  const front = windows.at(-1)
  // Read at the click: a new function for each change of the list would draw every card again.
  const latest = useRef({ openPage, conversations })
  useLayoutEffect(() => { latest.current = { openPage, conversations } })
  const openSession = useCallback((id: string) => {
    const { openPage, conversations } = latest.current
    const conversation = openPage && conversations.get(id)
    if (conversation) openPage(conversation)
    else openOver(id)
  }, [openOver])
  // Reading or answering the last request can remove a remote row. Its thread
  // stays open independently of the background list, including during reconnect.
  const canOpen = useCallback((id: string) => conversations.has(id) || !!remoteSession(id) &&
    (remote.pending || remote.sources.some(source => source.link.id === remoteSession(id)?.linkId)
      || remote.failures.some(source => source.link.id === remoteSession(id)?.linkId)), [conversations, remote])
  // A dead link, or a session deleted meanwhile: there is no window to send back.
  useEffect(() => {
    if (loading) return
    for (const { key, id, phase } of windows) if (phase !== 'left' && !canOpen(id)) left(key)
  }, [windows, canOpen, loading, left])
  // A width kept for the page's own panel would leave nothing of the thread in a window.
  const overlaid = front && front.phase !== 'left' ? front.key : null
  useLayoutEffect(() => setPanelOverlay('wall', overlaid !== null), [overlaid])
  useLayoutEffect(() => () => setPanelOverlay('wall', false), [])

  const scope = view?.id ?? `activity:${section ?? 'live'}`
  const { dismissed, dismiss } = useDismissed(scope)
  const pinned = useMemo(() => view?.pinned.filter((id) => factsById.has(id)) ?? [], [view, factsById])
  // A removal lapses once the session does something new.
  const isDismissed = useCallback((id: string) => {
    const at = dismissed[id]
    return at !== undefined && (factsById.get(id)?.activityAt ?? 0) <= at
  }, [dismissed, factsById])
  const wanted = useMemo(
    () => unheard ? [] : [...new Set([...pinned, ...result.ids])].filter((id) => !isDismissed(id)).slice(0, MAX_WALL_TILES),
    [unheard, pinned, result.ids, isDismissed],
  )

  const placement = useRef<WallPlacement | null>(null)
  const question = `${loading}\n${scope}\n${view ? query : ''}`
  // While a window is on its way the cards hold still, the one it leaves or returns to as well as the
  // others: what has changed shows once it is in front of them, or back.
  if (placement.current?.key !== question || !windows.some(isMoving)) {
    // A session just opened keeps its card, answered or read as it may be: its window returns there.
    placement.current = placeTiles(placement.current, question, wanted,
      (id) => !isDismissed(id) && (factsById.get(id)?.unread === true || windows.some((one) => one.id === id)))
  }
  const { ids: placed, away } = placement.current

  // Sections have no stored view to keep a layout in: the choice stays on this device.
  const [sectionLayout, setSectionLayoutState] = useState<WallLayoutMode>(() => {
    const stored = localStorage.getItem(SECTION_LAYOUT_KEY)
    return LAYOUTS.find((mode) => mode === stored) ?? 'auto'
  })
  const layoutMode = view ? (view.layout ?? 'auto') as WallLayoutMode : sectionLayout

  // Grid sized from the space it actually has.
  const wall = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ width: 1200, height: 800 })
  useLayoutEffect(() => {
    const node = wall.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => { if (entry) setSize({ width: entry.contentRect.width - inset, height: entry.contentRect.height - inset }) })
    observer.observe(node)
    return () => observer.disconnect()
  }, [inset])
  const { refreshing, refresh } = useRefreshLists()
  const layout = wallLayout(placed.length, size.width, size.height, layoutMode, gap)

  /** A session stands in front: the wall only shows. */
  const covered = isAhead(front) && canOpen(front.id)
  // Told to the wall once the window is on its way: it goes through everything the cards hold.
  const [asleep, setAsleep] = useState(covered)
  useEffect(() => {
    const timer = setTimeout(() => setAsleep(covered), UNDER_WAY_MS)
    return () => clearTimeout(timer)
  }, [covered])
  const desk = useRef<HTMLDivElement>(null)
  useEffect(() => asleep ? restWithin(desk.current!) : undefined, [asleep])

  const queryInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (covered) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || typing(event.target) || !bare(event)) return
      // What stands over the wall, or lists its own choices, keeps its keys.
      if ((event.target as HTMLElement).closest('[role="dialog"],[role="menu"],[role="listbox"]')) return
      if (event.key === '/' && queryInput.current) {
        event.preventDefault()
        queryInput.current.focus()
        return
      }
      const chosen = placed[(digitOf(event) ?? 0) - 1]
      if (!chosen) return
      // The session's composer takes focus right away: the digit must not land in it.
      event.preventDefault()
      openSession(chosen)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [placed, covered, openSession])

  const togglePin = useCallback((id: string) => {
    if (!view) return
    updateView(view.id, { pinned: view.pinned.includes(id) ? view.pinned.filter((entry) => entry !== id) : [...view.pinned, id].slice(-32) })
  }, [view, updateView])
  const dismissTile = useCallback((id: string) => {
    if (view?.pinned.includes(id)) updateView(view.id, { pinned: view.pinned.filter((entry) => entry !== id) })
    dismiss(id, factsById.get(id)?.activityAt ?? Date.now())
  }, [view, updateView, dismiss, factsById])
  const setLayout = (mode: WallLayoutMode) => {
    if (view) return updateView(view.id, { layout: mode })
    localStorage.setItem(SECTION_LAYOUT_KEY, mode)
    setSectionLayoutState(mode)
  }

  const waits = (ids: readonly string[]) => ids.some((id) => factsById.get(id)?.state === 'attention')
  const tabs: WallTab[] = [
    ...SECTION_TABS.map((key): WallTab => {
      const ids = key === section && !view ? result.ids : sectionIds(key)
      // Waiting sessions colour the count wherever they show, as on saved views.
      return {
        value: `section:${key ?? 'live'}`, label: t(SECTION_LABELS[key ?? 'live']), count: ids.length, attention: (key === null || key === 'awaiting') && waits(ids),
        modified: false, divided: false, data: { 'data-wall-section': key ?? 'live' },
      }
    }),
    // Sections first, saved views after the rule.
    ...tabViews.map((entry, index): WallTab => {
      const ids = entry.id === view?.id ? result.ids : evaluateSessionQuery(entry.query, facts, now).ids
      return {
        value: `view:${entry.id}`, label: viewName(entry, t), count: ids.length, attention: waits(ids),
        modified: entry.id === view?.id && modified, divided: index === 0, data: { 'data-wall-view': entry.id },
      }
    }),
  ]
  const openTab = (value: string) => {
    if (value.startsWith('view:')) return setParams({ view: value.slice(5) }, { replace: true })
    const next = SECTION_TABS.find((key) => `section:${key ?? 'live'}` === value) ?? null
    setParams(next ? { show: next } : {}, { replace: true })
  }

  const capped = result.ids.length > wanted.length - pinned.length && wanted.length === MAX_WALL_TILES

  const sample = conversations.get(placed[0] ?? '')
  return {
    canOpen,
    // What is on the wall.
    section, view, views, tabs, tab: view ? `view:${view.id}` : `section:${section ?? 'live'}`, openTab, scope,
    placed, away, tidy: () => away.forEach((id) => dismissTile(id)), pinned, layout, layoutMode, setLayout, loading: loading || (!placed.length && (remote.loadingActivity || directory.pending)), list,
    // What its tiles read.
    facts, factsById, conversations, projects, projectList, decisions, waitingRuns, now, togglePin, dismissTile, openSession,
    // The query of a saved view.
    query, setQuery, modified, queryInput, total: result.total,
    revert: () => { if (view) setQuery(view.query) },
    /** What the wall holds, in words. */
    summary: view ? describeQuery(result.tokens, projectList, t) : t(section ? SECTION_LABELS[section] : 'wall.section.liveHint'),
    /** More sessions answer than the wall opens at once. */
    capped,
    /** Fewer are here than answer: a limit in the query, or the wall's own. */
    more: result.total > result.ids.length || capped,
    /** What a new view starts from: the query on screen, or the one the section stands for. */
    seedQuery: view ? query : SECTION_QUERIES[section ?? 'live'],
    saveView: () => {
      if (!view) return
      updateView(view.id, { query })
      setParams({ view: view.id }, { replace: true })
    },
    addView: (name: string, created: string) => {
      const added: SessionView = { id: newViewId(), name, preset: null, query: created, layout: layoutMode, pinned: [] }
      saveViews([...views, added])
      setParams({ view: added.id }, { replace: true })
    },
    renameView: (id: string, name: string) => updateView(id, { name }),
    deleteView: (id: string) => {
      saveViews(views.filter((entry) => entry.id !== id))
      if (id === view?.id) setParams({}, { replace: true })
    },
    // The windows in front of it.
    windows, covered, asleep, arrived, close, left,
    // Its places in the page.
    desk, wall, refreshing, refresh,
    /** The session its settings preview the cards on: the first one here, else the first there is. */
    sample: sample && !('remote' in sample) ? sample : list.data?.[0] ?? null,
  }
}

export type Wall = ReturnType<typeof useWall>

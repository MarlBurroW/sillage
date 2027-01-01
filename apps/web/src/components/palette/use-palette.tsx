import { useQueryClient } from '@tanstack/react-query'
import { Maximize2, Radio, SquareKanban, Ticket, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useMatch } from 'react-router-dom'
import { newConversationPath, SEARCH_MIN_QUERY, sessionReference } from '@sillage/protocol'
import type { ProjectActionDto } from '@sillage/protocol'
import { actionView, useActions, useRunAction } from '../../lib/actions'
import type { ActivityCounts } from '../../lib/activity'
import { useAgentAvailability } from '../../lib/agents'
import { useCreateCard } from '../../lib/cards'
import { addedAgentPages } from '../../lib/cli-settings'
import { copyText } from '../../lib/clipboard'
import { saveDraft } from '../../lib/composer-drafts'
import { prefillComposer } from '../../lib/composer-ref'
import { toggleConcentration, useConcentration } from '../../lib/concentration'
import { liveBackground, liveSeq, liveStatus } from '../../lib/conversation-status'
import {
  useAllConversations,
  useArchiveConversation,
  useRenameConversation,
  useSetConversationCard,
  useToggleFavorite,
} from '../../lib/conversations'
import { openDecision, useDecisions } from '../../lib/decisions'
import { focusEditorFile, useOpenPanelFile } from '../../lib/editor-focus'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { bare, modPressed } from '../../lib/keys'
import { useMcpServers } from '../../lib/mcp'
import { countsLabel } from '../nav/shared'
import {
  CREATE_GROUP,
  PALETTE_FILES_MIN_QUERY,
  SESSION_GROUP,
  WEIGHT,
  browsePalette,
  field,
  groupByKind,
  paletteUsageBoosts,
  parsePaletteQuery,
  prefixKinds,
  rankPalette,
  recentPalette,
  recordPaletteUse,
  restingPalette,
  scopePalette,
  usePaletteCatalog,
  usePaletteFiles,
  type PaletteGroup,
  type PaletteHit,
  type PaletteItem,
  type PaletteNotice,
  type PalettePrefix,
  type PaletteStep,
  type ScopedPalette,
} from '../../lib/palette'
import { setPanelOpen, setPanelTab, showTerminal, type PanelTab } from '../../lib/panel'
import { sessionsPath } from '../../lib/back-target'
import { useJump } from '../../lib/phone-nav'
import { projectViewOf, projectViewPath } from '../../lib/project-view'
import { useNavModel } from '../nav/nav-model'
import { setNavColumnFolded } from '../../lib/sidebar'
import { useProjects } from '../../lib/projects'
import { queryKeys } from '../../lib/query-keys'
import { toggleRadio, useRadio, useRadioStation } from '../../lib/radio'
import { isUnread } from '../../lib/reads'
import { useOfferedResumes } from '../../lib/restart-resume'
import { useSchedules } from '../../lib/schedules'
import { useMachineSearch } from '../../lib/machine-search'
import { useMessageSearch } from '../../lib/search'
import { useCurrentUser } from '../../lib/session'
import { useSessionCommands } from '../../lib/session-commands'
import { shadowedBySection, useSessionViews, viewName } from '../../lib/session-views'
import { pressed } from '../../lib/shortcuts'
import { toggleSounds, useSoundPrefs } from '../../lib/sounds'
import { useTheme } from '../../lib/theme'
import { useSetConversationTopic, useTopics } from '../../lib/topics'
import { projectScope } from '../../lib/workspace-scope'
import { visibleSections } from '../../routes/SettingsPage'
import {
  buildAttentionItems,
  buildCreateItems,
  buildFileItems,
  buildMessageItems,
  linkedItem,
  buildPaletteItems,
  buildSessionItems,
  ICON,
  type PaletteActionOp,
} from './items'

/** Stable empty topic list, so the session commands do not rebuild while topics load. */
const NO_TOPICS: never[] = []

/**
 * On a phone, rows per group allow several projects at a glance. A lone group gets all available
 * space; expanded groups show everything up to a readable limit.
 */
const GROUP_ROWS = 5
const SOLO_ROWS = 12
const EXPANDED_ROWS = 40
/** Rows waiting on the user before any query: beyond a handful, Activity is the place to triage. */
const ATTENTION_ROWS = 6
/**
 * On a computer, before anything is typed: enough of each to start from, the rest behind the figure
 * of its heading. The places of a project are few and all of them stand there.
 */
const RESTING_ROWS = { scoped: 3, everywhere: 4, places: 6 }
/** Then while typing: among others, in a list of one kind asked for by a sign, and alone. */
const DESK_ROWS = { shared: 4, commands: 5, signed: 8, alone: 10, away: 8 }
/** What a press on « Afficher N de plus » adds: a board of a thousand cards is not drawn at once. */
const DESK_MORE = 100
/** Shorter texts name nothing worth creating, and would offer the rows on every first letter. */
const CREATE_MIN_QUERY = 3
/** How long a confirmation stays before the palette closes on its own. */
const NOTICE_CLOSE_MS = 900

/** What a line of the list is. */
export type PaletteRow =
  | { type: 'hit'; key: string; group: string; hit: PaletteHit }
  /** next is the first newly revealed result and receives selection. */
  | { type: 'more'; key: string; group: string; hidden: number; next: string | undefined }
  /** Lifts the project scope, keeping the query. */
  | { type: 'widen'; key: string; group: string; count: number }
  /** Applies the text typed in a step. */
  | { type: 'action'; key: string; group: string; label: string; disabled: boolean }

/** A stretch of the list the Tab key jumps between: a group of results, or a row standing alone. */
export type PaletteBlock =
  | { type: 'group'; key: string; group: PaletteGroup; rows: Row[]; /** How many more a computer's heading offers. */ hidden?: number }
  | { type: 'single'; key: string; rows: [Row] }

type Row = PaletteRow
type Block = PaletteBlock

const NOTHING: ScopedPalette = { groups: [], elsewhere: 0, fallback: false }
const NO_USAGE: ReadonlyMap<string, number> = new Map()

function layout(groups: readonly PaletteGroup[], expanded: ReadonlySet<string>, scopeId: string | null): Block[] {
  return groups.map((group): Block => {
    // The scoped project is what the palette is about: it keeps a lone group's room beside the
    // others. So do the open session's commands, which nobody finds behind a fold.
    const roomy = groups.length === 1 || group.key === SESSION_GROUP || (scopeId !== null && group.projectId === scopeId)
    const limit = roomy ? SOLO_ROWS : GROUP_ROWS
    const shown = group.hits.slice(0, expanded.has(group.key) ? EXPANDED_ROWS : limit)
    const rows: Row[] = shown.map((hit) => ({ type: 'hit', key: hit.item.key, group: group.key, hit }))
    const hidden = Math.min(group.hits.length, EXPANDED_ROWS) - shown.length
    if (hidden > 0) {
      const next = group.hits[shown.length]?.item.key
      rows.push({ type: 'more', key: `more:${group.key}`, group: group.key, hidden, next })
    }
    return { type: 'group', key: group.key, group, rows }
  })
}

/** The same on a computer: the heading offers the rest, so every row is a result. One left alone is shown rather than offered. */
function deskLayout(groups: readonly PaletteGroup[], limitOf: (group: PaletteGroup) => number, added: ReadonlyMap<string, number>): Block[] {
  return groups.map((group): Block => {
    const limit = limitOf(group)
    const room = (group.hits.length === limit + 1 ? limit + 1 : limit) + (added.get(group.key) ?? 0)
    const shown = group.hits.slice(0, room)
    return { type: 'group', key: group.key, group, hidden: group.hits.length - shown.length, rows: shown.map((hit) => ({ type: 'hit', key: hit.item.key, group: group.key, hit })) }
  })
}

/**
 * Search palette with one input and every destination. Opened inside a project it searches that
 * project, shown as a token before the input; without the token it searches everywhere. Project
 * names restrict queries, kind names list that kind, and a leading `>`, `#` or `/` keeps commands,
 * tickets or files. The open session's commands have their own group, and the typed text can start a
 * session or a ticket. In-memory UI data responds instantly; only files and message content query the
 * server.
 *
 * Everything but its look, which a phone (`PhonePalette`) and a computer (`DeskPalette`) each have:
 * on a phone results are grouped by project; `desk` groups them by kind, and never chooses a line
 * that would create something.
 */
export function usePalette({
  open,
  onOpenChange,
  desk,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  desk: boolean
}) {
  const t = useTranslate()
  const navigate = useJump()
  const queryClient = useQueryClient()
  const listId = useId()
  const list = useRef<HTMLDivElement>(null)
  /** Selected file to focus on close instead of the trigger. */
  const chosenFile = useRef<{ scope: string; path: string } | null>(null)
  const [query, setQuery] = useState('')
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  /** Rows added to a group of a computer's list, by its key. */
  const [added, setAdded] = useState<ReadonlyMap<string, number>>(new Map())
  const [scope, setScope] = useState<string | null>(null)
  /** Project the shortcut returns to once the token is removed. */
  const [home, setHome] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  /** Question asked in place of the search: a list to pick from or a value to type. */
  const [step, setStep] = useState<PaletteStep | null>(null)
  /** The search as a computer finds it again when the step is left. */
  const before = useRef<{ query: string; activeKey: string | null; added: ReadonlyMap<string, number> } | null>(null)
  const restored = useRef<typeof before.current>(null)
  const [notice, setNotice] = useState<PaletteNotice | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const machineMenu = useRef<HTMLButtonElement>(null)
  const openPanelFile = useOpenPanelFile()

  const conversationRoute = useMatch('/p/:projectId/c/:conversationId')
  const discussionRoute = useMatch('/discussions/:conversationId')
  const concentration = useConcentration()
  const features = useFeatures()
  const radioPlaying = useRadio() !== 'off'
  const radioName = useRadioStation().data?.title ?? ''
  const soundsOn = useSoundPrefs().enabled
  const canConcentrate = Boolean(conversationRoute || discussionRoute)
  const boardRoute = useMatch('/p/:projectId/board')
  const projectRoute = useMatch('/p/:projectId/*')
  const currentProjectId = projectRoute?.params.projectId ?? null
  const routeId = conversationRoute?.params.conversationId ?? discussionRoute?.params.conversationId
  const draft = routeId === 'new'
  const currentConversationId = draft ? null : (routeId ?? null)

  // Set while rendering rather than in an effect: the first painted frame must already be scoped,
  // or the unscoped results flash on every opening.
  if (open !== wasOpen) {
    setWasOpen(open)
    setScope(open ? currentProjectId : null)
    setHome(open ? currentProjectId : null)
  }

  const { data: user } = useCurrentUser()
  const { data: instance } = useInstance()
  const { data: availability } = useAgentAvailability()
  const { data: projects } = useProjects()
  const { data: conversations } = useAllConversations()
  const { data: schedules } = useSchedules()
  const { data: actions } = useActions()
  const { data: decisions } = useDecisions('pending')
  const cutSessions = useOfferedResumes()
  const sessionCommands = useSessionCommands()
  // mutate is stable, the mutation object is not: avoid rebuilding results every render.
  const { mutate: startAction } = useRunAction()
  const { mutate: renameConversation } = useRenameConversation()
  const { mutate: archiveConversation } = useArchiveConversation()
  const { mutate: favoriteConversation } = useToggleFavorite()
  const { mutate: linkCard } = useSetConversationCard()
  const { mutate: fileConversation } = useSetConversationTopic()
  // Current-project actions run in the current conversation worktree; other projects navigate first.
  // A launch opens nothing (a notice reports its end); review opens Actions to inspect commands
  // before execution.
  const runAction = useCallback(
    (action: ProjectActionDto, op: PaletteActionOp) => {
      if (op === 'open') {
        const href = actionView(action).href
        if (href) window.open(href, '_blank', 'noreferrer')
        return
      }
      const here = action.projectId === currentProjectId
      if (!here) navigate(projectViewPath(action.projectId, projectViewOf(action.projectId)))
      if (op === 'review') {
        setPanelTab('actions')
        setPanelOpen(true)
      } else if (op === 'output') {
        if (action.lastRun) showTerminal(action.lastRun.terminalId)
      } else {
        startAction({ action, op, conversationId: here ? (currentConversationId ?? undefined) : undefined })
      }
    },
    [currentProjectId, currentConversationId, navigate, startAction],
  )
  const { data: mcp } = useMcpServers()
  const { data: catalog } = usePaletteCatalog(open)
  const [theme, applyTheme] = useTheme()

  const { remote, linked } = useNavModel()
  const visibleProjects = useMemo(() => projects ?? [], [projects])
  const projectsById = useMemo(
    () => new Map(visibleProjects.map((project) => [project.id, project])),
    [visibleProjects],
  )
  // An archived or unknown project cannot hold the token: the palette would search nothing.
  const scopeProject = scope ? projectsById.get(scope) : undefined
  const scopeId = scopeProject?.id ?? null
  const homeProject = home ? projectsById.get(home) : undefined
  const homeId = homeProject?.id ?? null
  /** Project whose shortcuts and recent conversations lead: the token's, otherwise the open one. */
  const focusId = scopeId ?? currentProjectId
  const focusProject = focusId ? projectsById.get(focusId) : undefined
  const { mutateAsync: createCard } = useCreateCard(focusId ?? '')

  // A step owns the input: its text is an answer, never a prefixed search.
  const live = useMemo(() => (step ? { prefix: null, text: query.trim() } : parsePaletteQuery(query)), [step, query])
  // Keep typing responsive while thousands of results rerank.
  const settled = useDeferredValue(live)
  const searching = open && !step
  const files = usePaletteFiles(searching && (live.prefix === null || live.prefix === '/') ? live.text : '', currentConversationId, scopeId)
  const machines = useMachineSearch(remote.sources, linked, searching && live.prefix === null && !scopeId ? live.text : null)
  const machineItems = useMemo(() => [
    ...machines.sessions.map(row => linkedItem(t, row)),
    ...machines.hits.map(({ session, match }) => linkedItem(t, session, match)),
  ], [machines.sessions, machines.hits, t])
  const everywhere = useMessageSearch(searching && live.prefix === null ? live.text : '')
  // A second, scoped request: the global one spends its few results across every project.
  const inScope = useMessageSearch(searching && live.prefix === null && scopeId ? live.text : '', scopeId)
  // Habits are read once per opening: results must not reorder under the cursor after a pick.
  const usage = useMemo(() => (open ? paletteUsageBoosts() : NO_USAGE), [open])

  // Reopening starts fresh because the previous search represented an earlier intent.
  useEffect(() => {
    if (open) return
    setQuery('')
    setActiveKey(null)
    setExpanded(new Set())
    setAdded(new Map())
    setStep(null)
    setNotice(null)
  }, [open])

  // New queries, results, scopes and steps invalidate old selection and expanded groups.
  useEffect(() => {
    // Back from a step: the search stands as it was left.
    const back = restored.current
    restored.current = null
    setActiveKey(back?.activeKey ?? null)
    setExpanded(new Set())
    setAdded(back?.added ?? new Map())
  }, [live.text, live.prefix, scopeId, step])

  // A confirmation of something invisible, such as a copy, has nothing left to offer.
  useEffect(() => {
    if (!notice?.close) return
    const timer = setTimeout(() => onOpenChange(false), NOTICE_CLOSE_MS)
    return () => clearTimeout(timer)
  }, [notice, onOpenChange])

  const enterScope = (projectId: string, clear: boolean) => {
    setScope(projectId)
    setHome(projectId)
    setNotice(null)
    if (clear) setQuery('')
    input.current?.focus()
  }
  const leaveScope = () => {
    setScope(null)
    setNotice(null)
    input.current?.focus()
  }
  const enterStep = (next: PaletteStep) => {
    before.current = desk ? { query, activeKey, added } : null
    setStep(next)
    setNotice(null)
    setQuery(next.type === 'input' ? next.initial : '')
    input.current?.focus()
  }
  const leaveStep = () => {
    restored.current = before.current
    setStep(null)
    setQuery(before.current?.query ?? '')
    before.current = null
    input.current?.focus()
  }
  // The proposed value is there to be replaced: selected, the first keystroke overwrites it.
  useEffect(() => {
    if (step?.type === 'input') input.current?.select()
  }, [step])

  const settings = useMemo(
    () => visibleSections(Boolean(user?.isAdmin), instance?.capabilities, addedAgentPages(availability?.agents)),
    [user?.isAdmin, instance?.capabilities, availability],
  )

  const currentConversation = useMemo(
    () => (currentConversationId ? conversations?.find((entry) => entry.id === currentConversationId) : undefined),
    [conversations, currentConversationId],
  )
  const { data: topics } = useTopics(currentConversation?.projectId)

  // Build only when opened: conversation lists change on every live event and closed palettes have
  // no use for updates.
  const { views: savedViews } = useSessionViews()
  const wallViews = useMemo(() => savedViews.filter((view) => !shadowedBySection(view)).map((view) => ({ id: view.id, name: viewName(view, t) })), [savedViews, t])
  const sessionItems = useMemo((): PaletteItem[] => {
    if (!open) return []
    const radioTitle = t(radioPlaying ? 'radio.palette.stop' : 'radio.palette.play')
    const radio: PaletteItem = {
      key: 'command:radio', kind: 'command', projectId: null,
      title: radioTitle, icon: <Radio size={15} className="roomy:size-4" />, note: radioName || undefined,
      fields: [field(radioTitle, 'title', WEIGHT.title), field(`radio lo-fi lofi music musique ${radioName}`, 'context', WEIGHT.context, { browse: true })],
      target: { type: 'run', run: toggleRadio },
    }
    const soundsTitle = t(soundsOn ? 'sounds.palette.mute' : 'sounds.palette.unmute')
    const sounds: PaletteItem = {
      key: 'command:sounds', kind: 'command', projectId: null,
      title: soundsTitle, icon: soundsOn ? <VolumeX size={15} className="roomy:size-4" /> : <Volume2 size={15} className="roomy:size-4" />,
      fields: [field(soundsTitle, 'title', WEIGHT.title), field(t('sounds.palette.keywords'), 'context', WEIGHT.context, { browse: true })],
      target: { type: 'run', run: toggleSounds },
    }
    const focus: PaletteItem[] = canConcentrate ? [{
      key: 'command:concentration', kind: 'command', projectId: null, group: SESSION_GROUP,
      title: t(concentration ? 'concentration.exit' : 'concentration.enter'),
      icon: <Maximize2 size={15} className="roomy:size-4" />,
      rank: desk ? Number.MAX_SAFE_INTEGER : undefined,
      fields: [field(t(concentration ? 'concentration.exit' : 'concentration.enter'), 'title', WEIGHT.title)],
      target: { type: 'run', run: toggleConcentration },
    }] : []
    const general = features('radio') ? [radio, sounds] : [sounds]
    if (!currentConversation) return [...focus, ...general]
    const { id, favorite, archivedAt } = currentConversation
    return [...focus, ...buildSessionItems({
      t,
      conversation: currentConversation,
      commands: sessionCommands,
      cards: catalog?.cards ?? [],
      rename: (title) => renameConversation({ id, title }),
      toggleFavorite: () => favoriteConversation({ id, favorite: !favorite }),
      toggleArchived: () => archiveConversation({ id, archived: archivedAt === null }),
      setCard: (cardId) => linkCard({ id, cardId }),
      topics: topics ?? NO_TOPICS,
      setTopic: (topicId) => fileConversation({ id, topicId }),
      features,
      desk,
      copyReference: async () => {
        const copied = await copyText(sessionReference(id))
        return { text: t(copied ? 'sessionRef.copied' : 'sessionRef.copyFailed'), error: !copied, close: copied }
      },
      openPanel: (tab: PanelTab) => {
        setPanelTab(tab)
        setPanelOpen(true)
      },
    }), ...general]
  }, [open, canConcentrate, concentration, radioPlaying, radioName, soundsOn, t, currentConversation, sessionCommands, catalog, renameConversation, favoriteConversation, archiveConversation, linkCard, topics, fileConversation, features, desk])
  // Counted when the palette opens, like what waits below: a line does not change its words while one reads it.
  const stateOf = useMemo(() => {
    const counts = new Map<string, ActivityCounts>()
    if (open && desk) for (const entry of conversations ?? []) {
      if (!entry.projectId || entry.scheduleId || entry.benchmarkId) continue
      const status = liveStatus(entry.id) ?? entry.status
      const of = counts.get(entry.projectId) ?? { awaiting: 0, running: 0, unread: 0 }
      if (status === 'awaiting_input') of.awaiting += 1
      else if (status === 'running' || liveBackground(entry.id) > 0) of.running += 1
      if (entry.archivedAt === null && isUnread(entry, liveSeq(entry.id))) of.unread += 1
      counts.set(entry.projectId, of)
    }
    return (projectId: string) => {
      const of = counts.get(projectId)
      return of ? countsLabel(of, t) : ''
    }
  }, [open, desk, conversations, t])
  const items = useMemo(
    () =>
      !open ? [] : [...sessionItems, ...buildPaletteItems({
        t,
        projects: visibleProjects,
        remote: remote.projects,
        currentProjectId: focusId,
        conversations: conversations ?? [],
        catalog,
        schedules: schedules ?? [],
        actions: actions ?? [],
        runAction,
        mcpServers: mcp?.servers ?? [],
        settings,
        theme,
        applyTheme,
        wallViews,
        features,
        desk,
        stateOf,
      })],
    [open, sessionItems, t, visibleProjects, remote.projects, focusId, conversations, catalog, schedules, actions, runAction, mcp, settings, theme, applyTheme, wallViews, features, desk, stateOf],
  )
  const fileItems = useMemo(
    () => buildFileItems(t, files.data, visibleProjects),
    [t, files.data, visibleProjects],
  )
  const messageItems = useMemo(
    // Scoped excerpts first: the builder keeps one per conversation, and these are the ones wanted.
    () => buildMessageItems(t, [...(scopeId ? (inScope.data ?? []) : []), ...(everywhere.data ?? [])], visibleProjects, conversations ?? []),
    [t, scopeId, inScope.data, everywhere.data, visibleProjects, conversations],
  )
  const stepItems = useMemo(() => (step?.type === 'pick' ? step.items() : []), [step])

  /**
   * What waits on the user, read when the palette opens rather than followed live: the list is on
   * screen for seconds, and each row still shows its session's live state.
   */
  const attention = useMemo((): PaletteItem[] => {
    if (!open || settled.text || settled.prefix || step) return []
    const visible = (projectId: string | null) =>
      scopeId ? projectId === scopeId : projectId === null || projectsById.has(projectId)
    const sessions = (conversations ?? []).flatMap((entry): string[] => {
      if (entry.id === currentConversationId || entry.scheduleId || entry.benchmarkId || !visible(entry.projectId)) return []
      const status = liveStatus(entry.id) ?? entry.status
      // A failure already read is history; one not yet seen is news.
      const failed = status === 'error' && entry.archivedAt === null && isUnread(entry, liveSeq(entry.id))
      return status === 'awaiting_input' || failed ? [entry.id] : []
    })
    const byKey = new Map(items.map((item) => [item.key, item]))
    return buildAttentionItems(
      t,
      byKey,
      {
        decisions: (decisions ?? []).filter((decision) => visible(decision.projectId)),
        sessions,
        cut: desk ? cutSessions.filter((session) => session.conversationId !== currentConversationId && visible(session.projectId)).map((session) => session.conversationId) : [],
      },
      (id) => openDecision(id),
    ).slice(0, desk ? undefined : ATTENTION_ROWS)
  }, [open, desk, settled, step, scopeId, projectsById, conversations, currentConversationId, items, decisions, cutSessions, t])

  const createItems = useMemo((): PaletteItem[] => {
    if (!open || step || settled.prefix || settled.text.length < CREATE_MIN_QUERY || !focusProject) return []
    const text = settled.text
    const projectId = focusProject.id
    return buildCreateItems(t, text, focusProject, {
      session: () => {
        const key = `new:${projectId}`
        saveDraft(key, { text, attachments: [], mentions: [], skills: [] })
        // An open draft of this project already read its saved text: hand it the new one directly.
        if (draft && currentProjectId === projectId) prefillComposer(text)
        else navigate(newConversationPath(projectId))
      },
      card: async () => {
        const card = await createCard({ title: text })
        void queryClient.invalidateQueries({ queryKey: queryKeys.palette.catalog() })
        const title = `#${card.number} ${card.title}`
        return {
          text: t('search.create.card.done'),
          item: {
            key: `card:${card.id}`,
            kind: 'card',
            projectId,
            title,
            icon: desk ? <SquareKanban {...ICON} /> : <Ticket {...ICON} />,
            note: t('search.create.card.open'),
            aside: t('search.create.card.open'),
            fields: [],
            target: { type: 'navigate', to: `/p/${projectId}/board?carte=${card.number}` },
            transient: true,
          },
        }
      },
    })
  }, [open, step, settled, focusProject, t, draft, currentProjectId, navigate, createCard, queryClient, desk])

  const view = useMemo((): ScopedPalette => {
    if (!open || step?.type === 'input') return NOTHING
    const context = {
      currentProjectId: focusId,
      projectOrder: visibleProjects.map((project) => project.id),
      usage,
    }
    if (step) {
      const groups = settled.text ? rankPalette(stepItems, settled.text, context) : browsePalette(stepItems, context)
      return { groups, elsewhere: 0, fallback: false }
    }
    if (!settled.text && !settled.prefix && desk) {
      return { groups: restingPalette(conversations ?? [], items, { scopeId, homeId, currentConversationId, projectOrder: context.projectOrder, usage, attention }), elsewhere: 0, fallback: false }
    }
    if (!settled.text && !settled.prefix) {
      const byKey = new Map(items.map((item) => [item.key, item]))
      const recent = recentPalette(conversations ?? [], byKey, {
        currentProjectId: focusId,
        currentConversationId,
        visibleProjects: new Set(visibleProjects.map((project) => project.id)),
        scoped: scopeId !== null,
        attention,
      })
      // Shortcut then Enter toggles concentration: the gesture depends on this row staying first.
      const command = byKey.get('command:concentration')
      if (command) recent.unshift({ key: SESSION_GROUP, projectId: null, score: 0, hits: [{ item: command, score: 0, title: [], detail: [] }] })
      return { groups: recent, elsewhere: 0, fallback: false }
    }
    // Server replies may lag a keystroke; rerank against current input so stale nonmatches never appear.
    const all = [
      ...items,
      ...machineItems,
      ...(settled.text.length >= PALETTE_FILES_MIN_QUERY ? fileItems : []),
      ...(settled.text.length >= SEARCH_MIN_QUERY ? messageItems : []),
    ]
    const kinds = settled.prefix ? prefixKinds(settled.prefix) : null
    const searchable = kinds ? all.filter((item) => kinds.has(item.kind)) : all
    const ranked = settled.text ? rankPalette(searchable, settled.text, context) : browsePalette(searchable, context)
    const narrowed = scopeId ? scopePalette(ranked, scopeId) : { groups: ranked, elsewhere: 0, fallback: false }
    const scoped = desk ? { ...narrowed, groups: groupByKind(narrowed, { home: homeId, projectOrder: context.projectOrder, browsing: !settled.text }) } : narrowed
    return createItems.length > 0
      ? { ...scoped, groups: [...scoped.groups, { key: CREATE_GROUP, projectId: null, score: 0, hits: createItems.map((item) => ({ item, score: 0, title: [], detail: [] })) }] }
      : scoped
  }, [open, desk, homeId, step, stepItems, settled, items, machineItems, fileItems, messageItems, conversations, focusId, scopeId, currentConversationId, visibleProjects, usage, attention, createItems])

  // Server results are pending, either debounce or an in-flight request.
  const fetching =
    searching &&
    (machines.pending || files.settling ||
      everywhere.settling ||
      (live.text.length >= PALETTE_FILES_MIN_QUERY && files.isFetching) ||
      (live.text.length >= SEARCH_MIN_QUERY && live.prefix === null && (everywhere.isFetching || inScope.isFetching)))
  const pending = live !== settled || fetching
  /** Something the search itself found, creations left out. */
  const found = view.groups.some((group) => group.key !== CREATE_GROUP)
  const none = (live.text !== '' || live.prefix !== null) && !found
  // Said once, it stays while one goes on typing: it would blink at every letter the servers have not answered yet.
  const [saidNone, setSaidNone] = useState(false)
  if (saidNone ? !none : none && !pending) setSaidNone(!saidNone)
  const waiting = none && pending && !saidNone

  const blocks = useMemo((): Block[] => {
    if (step?.type === 'input') {
      const text = live.text
      return [{
        type: 'single',
        key: 'submit',
        rows: [{ type: 'action', key: 'submit', group: 'submit', label: step.action(text), disabled: !text || text === step.initial.trim() }],
      }]
    }
    const resting = !settled.text && !settled.prefix
    const limitOf = (group: PaletteGroup) =>
      step ? DESK_MORE
        : resting ? (group.projectId ? RESTING_ROWS.places : scopeId ? RESTING_ROWS.scoped : RESTING_ROWS.everywhere)
          : view.fallback ? DESK_ROWS.away
            : settled.prefix ? (settled.prefix === '>' ? (settled.text ? DESK_ROWS.shared : DESK_ROWS.commands) : DESK_ROWS.signed)
              : view.groups.filter((entry) => entry.key !== CREATE_GROUP).length === 1 ? DESK_ROWS.alone : DESK_ROWS.shared
    const listed = desk
      // Until the servers have answered, a search that has found nothing says so about nothing.
      ? deskLayout(waiting ? [] : view.groups, limitOf, added)
      : layout(view.groups, expanded, view.fallback ? null : scopeId)
    if (notice?.item) {
      const item = notice.item
      // Under a key of its own: the lists reread since may already show what was just made.
      listed.unshift({ type: 'single', key: 'notice', rows: [{ type: 'hit', key: `notice:${item.key}`, group: 'notice', hit: { item, score: 0, title: [], detail: [] } }] })
    }
    // After the results and before the creations: a search that found nothing useful is one Enter
    // away from the other projects, and starting something new stays the last resort.
    if (desk) {
      // Files are only read in the project searched: with nothing found, looking further is still worth a line.
      if (scopeId && !step && !resting && !waiting && !view.fallback && (view.elsewhere > 0 || !found)) {
        listed.push({ type: 'single', key: 'widen', rows: [{ type: 'widen', key: 'widen', group: 'widen', count: view.elsewhere }] })
      }
    } else if (view.elsewhere > 0) {
      const widen: Block = { type: 'single', key: 'widen', rows: [{ type: 'widen', key: 'widen', group: 'widen', count: view.elsewhere }] }
      const create = listed.findIndex((block) => block.key === CREATE_GROUP)
      listed.splice(create === -1 ? listed.length : create, 0, widen)
    }
    return listed
  }, [step, live.text, settled, view, found, waiting, expanded, added, desk, scopeId, notice])
  const rows = useMemo(() => blocks.flatMap((block): Row[] => block.rows), [blocks])
  /**
   * The first line, until another is chosen. Not on a computer when the search found nothing: what is
   * left there creates something, and Enter would do it by surprise.
   */
  const chosen = rows.findIndex((row) => row.key === activeKey)
  const activeIndex = chosen === -1 && !(desk && !found && !step && !notice?.item) ? 0 : chosen
  const active = rows[activeIndex]
  /** Project the selected row would put in the token. */
  const scopeTarget =
    !step && active?.type === 'hit' && active.hit.item.kind === 'project' && active.hit.item.projectId !== scopeId
      ? active.hit.item.projectId
      : null
  /** The selected result has an address, so it can open beside the current view. */
  const canOpenAside = active?.type === 'hit' && active.hit.item.target.type === 'navigate'

  // Keep keyboard selection visible when it leaves the viewport, and the first heading with the first line.
  useEffect(() => {
    if (activeIndex === 0 && desk) list.current?.scrollTo({ top: 0 })
    else list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active?.key, activeIndex, desk])

  /**
   * Open files where searched: the open conversation and worktree for its project, otherwise the
   * project panel on its usual landing page to preserve that preference.
   */
  const openFile = (projectId: string, path: string) => {
    let scopeKey: string
    if (projectId === currentProjectId && currentConversationId) {
      scopeKey = currentConversationId
    } else {
      scopeKey = projectScope(projectId)
      const hasPanel = projectId === currentProjectId && (draft || boardRoute !== null)
      if (!hasPanel) navigate(projectViewPath(projectId, projectViewOf(projectId)))
    }
    openPanelFile(scopeKey, path)
    chosenFile.current = { scope: scopeKey, path }
  }

  const run = (item: PaletteItem, aside: boolean) => {
    const { target } = item
    if (!item.transient && item.kind !== 'message') recordPaletteUse(item.key)
    if (target.type === 'step') {
      enterStep(target.step)
      return
    }
    if (target.type === 'stay') {
      void target.run().then(
        (outcome) => {
          setNotice(outcome)
          setQuery('')
          input.current?.focus()
        },
        (error: unknown) => setNotice({ text: error instanceof Error ? error.message : t('search.action.failed'), error: true }),
      )
      return
    }
    onOpenChange(false)
    if (target.type === 'navigate') {
      // The app's own address: a new tab in a browser, a new window in the desktop app.
      if (aside) window.open(target.to, '_blank')
      // A phone has a page for what stands beside the others on a computer.
      else {
        if (desk && item.key.startsWith('remote:')) setNavColumnFolded(false)
        navigate(!desk && item.kind === 'project' && item.projectId ? sessionsPath(item.projectId) : target.to)
      }
    } else if (target.type === 'run') target.run()
    else openFile(target.projectId, target.path)
  }

  const choose = (row: Row | undefined, aside = false) => {
    if (!row) return
    if (row.type === 'hit') {
      run(row.hit.item, aside)
    } else if (row.type === 'widen') {
      leaveScope()
    } else if (row.type === 'action') {
      if (row.disabled || step?.type !== 'input') return
      onOpenChange(false)
      step.submit(live.text)
    } else {
      // Expansion retains keyboard control and selects the first revealed result where attention goes.
      setExpanded((current) => new Set([...current, row.group]))
      setActiveKey(row.next ?? null)
    }
  }

  /** The rest of a group, a hundred lines at a time. From the keyboard, the choice goes to the first one shown. */
  const showMore = (group: string, choose: boolean) => {
    const block = blocks.find((entry) => entry.type === 'group' && entry.key === group)
    if (block?.type !== 'group') return
    setAdded((current) => new Map(current).set(group, (current.get(group) ?? 0) + DESK_MORE))
    if (choose) setActiveKey(block.group.hits[block.rows.length]?.item.key ?? null)
    input.current?.focus()
  }
  /** The last line shown of a group that holds more: → goes on. */
  const more = desk && active
    ? blocks.find((block) => block.type === 'group' && (block.hidden ?? 0) > 0 && block.rows.at(-1)?.key === active.key)
    : undefined

  const jumpBlock = (direction: 1 | -1) => {
    const current = active ? blocks.findIndex((block) => block.rows.some((row) => row.key === active.key)) : -1
    // Include the machine picker at the wrap point, even when there are no local matches.
    if (machineMenu.current && (blocks.length === 0 || current === (direction === 1 ? blocks.length - 1 : 0))) {
      machineMenu.current.focus()
      return
    }
    if (!active) {
      setActiveKey(blocks.at(direction === 1 ? 0 : -1)?.rows[0]?.key ?? null)
      return
    }
    if (blocks.length < 2) return
    const next = blocks[(current + direction + blocks.length) % blocks.length]
    setActiveKey(next?.rows[0]?.key ?? null)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (rows.length === 0) return
      const delta = event.key === 'ArrowDown' ? 1 : -1
      const next = activeIndex === -1 ? (delta === 1 ? 0 : rows.length - 1) : (activeIndex + delta + rows.length) % rows.length
      setActiveKey(rows[next]?.key ?? null)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(active, modPressed(event))
    } else if (event.key === 'Tab' && !event.shiftKey && scopeTarget) {
      // The typed text named the project: it has done its job once the token holds it.
      event.preventDefault()
      enterScope(scopeTarget, true)
    } else if (
      desk && event.key === 'ArrowRight' && !event.shiftKey && bare(event) &&
      // Elsewhere in the text the arrow moves the caret.
      event.currentTarget.selectionStart === event.currentTarget.value.length &&
      (more || scopeTarget || (active?.type === 'hit' && active.hit.item.target.type === 'step'))
    ) {
      // What Enter or Tab would do with a line that leads further, under the arrow its end draws.
      event.preventDefault()
      if (more) showMore(more.key, true)
      else if (scopeTarget) enterScope(scopeTarget, true)
      else choose(active)
    } else if (event.key === 'Tab' && (desk || blocks.length > 1)) {
      // The window's focus loop must not move us straight back from the machine picker.
      event.preventDefault()
      event.stopPropagation()
      jumpBlock(event.shiftKey ? -1 : 1)
    } else if (
      event.key === 'Backspace' &&
      (step || scopeId) &&
      // A held key that just emptied the query must not carry on into the token.
      !event.repeat &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0
    ) {
      event.preventDefault()
      if (step) leaveStep()
      else leaveScope()
    }
  }

  /**
   * Pressing the shortcut again switches between the project and everywhere without losing the
   * query. Outside a project there is nothing to switch, so the event reaches the shell, which
   * closes the palette as before.
   */
  const onShortcut = (event: React.KeyboardEvent) => {
    if (!pressed(event.nativeEvent, 'palette')) return
    if (!step && !scopeId && !homeProject) return
    event.preventDefault()
    event.stopPropagation()
    // Inside a step the shortcut has no scope to switch, and closing would lose the answer.
    if (step) return
    if (scopeId) leaveScope()
    else if (homeProject) enterScope(homeProject.id, false)
  }

  const typed = live.text !== '' || live.prefix !== null
  const placeholder = step
    ? step.placeholder
    : scopeProject
      ? t('search.placeholder.scoped', { name: scopeProject.name })
      : t('search.placeholder')

  /** Escape answers what is in front: the step first, then the text on a computer, the palette last. */
  const onEscape = (event: KeyboardEvent) => {
    if (!step && !(desk && query)) return
    event.preventDefault()
    if (step) leaveStep()
    else changeQuery('')
  }
  const changeQuery = (next: string) => {
    setQuery(next)
    // The outcome of the previous action belongs to the previous text.
    setNotice(null)
  }
  /** One family of results, by the sign that stands for it: pressed again, everything. The words stay. */
  const togglePrefix = (prefix: PalettePrefix) => {
    changeQuery(live.prefix === prefix ? live.text : `${prefix} ${live.text}`)
    input.current?.focus()
  }
  /** A file chosen takes the focus, not what opened the palette. */
  const onCloseAutoFocus = (event: Event) => {
    const file = chosenFile.current
    if (!file) return
    chosenFile.current = null
    event.preventDefault()
    focusEditorFile(file.scope, file.path)
  }

  return {
    machines, query, changeQuery, live, step, notice, placeholder, typed, pending, none: none && !waiting,
    input, machineMenu, list, listId, blocks, rows, active, activeIndex, view,
    scopeProject, homeProject, scopeTarget, more, canOpenAside, projectsById, currentProjectId,
    setActiveKey, choose, showMore, enterScope, leaveScope, leaveStep, togglePrefix,
    onKeyDown, onShortcut, onEscape, onCloseAutoFocus,
    filesFailed: files.isError && searching && live.text.length >= PALETTE_FILES_MIN_QUERY,
    inWindow: instance?.profile === 'desktop',
  }
}

export type Palette = ReturnType<typeof usePalette>

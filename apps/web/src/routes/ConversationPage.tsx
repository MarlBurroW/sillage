import { TriangleAlert } from 'lucide-react'
import { useModelStandIn } from '../lib/model-fallback'
import { ConversationLoading, isNotFound, PageLoadError, PageNotFound } from '../components/PageLoading'
import { conversationPath, newConversationPath, type ConversationDto } from '@sillage/protocol'
import { agentLabel } from '../lib/agent-identities'
import { focusComposer } from '../lib/composer-focus'
import { useConcentration, useConcentrationEscape } from '../lib/concentration'
import { ThreadLoading } from '../components/ThreadLoading'
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ApiRequestError, outOfReach } from '../lib/api'
import { refreshFileLinks } from '../lib/file-links'
import { Composer } from '../components/chat/Composer'
import { AgentDefaultOfferBar } from '../components/chat/AgentDefaultControls'
import { ThreadStrip } from '../components/chat/StepLine'
import { ConversationStatusBar } from '../components/chat/status-bar/ConversationStatusBar'
import { ThreadSearch } from '../components/chat/ThreadSearch'
import { lazyPage, Nothing } from '../components/LazyPage'
import { SideQuestionPanel, ThreadGoalDialog } from '../components/windows'
import { useAgentCapabilities, useAgentModels, useConversationAgent, useMentionableAgents } from '../lib/agents'
import { syncClaudeConversation } from '../lib/claude-sessions'
import { Banner, cx } from '../components/ui'
import {
  useHandoff,
  interruptConversation,
  useAllConversations,
  useConversation,
} from '../lib/conversations'
import { useFileDrop } from '../lib/file-drop'
import { useConversationConfig } from '../lib/conversation-config'
import { CardRefContext } from '../lib/card-refs'
import { FileLinkContext } from '../lib/file-links'
import { useTranslate } from '../lib/i18n'
import { lazyWithReload } from '../lib/lazy-reload'
import { clearSubAgent, setPanelOpen, setPanelTab, showAgentList, usePanelLayout, usePanelPresence, usePanelTab } from '../lib/panel'
import { useProjects } from '../lib/projects'
import { useTrackRead } from '../lib/reads'
import { useCurrentUser } from '../lib/session'
import { useRunningToolLabel } from '../lib/tool-style'
import { messageHistory } from '../lib/turns'
import { SignalRow } from '../components/chat/Signals'
import { useWithOutbox } from '../lib/outbox'
import { useChatStream } from '../lib/use-chat-stream'
import { uuidv4 } from '../lib/uuid'
import { wsClient } from '../lib/ws-client'
import { useVoiceTarget } from '../lib/voice/target'
import { useWorktrees } from '../lib/worktrees'
import { answers } from '../lib/shortcuts'
import { togetherSignals, TurnNowContext, useTurnStep } from '../lib/turn-now'
import { useStatusBar } from '../lib/status-bar'
import { useStatusStream } from '../lib/status-data'
import { useStructuralSharing } from '../lib/structural-sharing'
import { useFeatures } from '../lib/features'
import { useWelcomeProfile } from '../lib/welcome'
import { ConversationCommands } from './conversation/ConversationCommands'
import { ConversationHeader } from './conversation/ConversationHeader'
import { ConversationSidePanel } from './conversation/ConversationSidePanel'
import { ConversationThreadContent } from './conversation/ConversationThreadContent'
import { ThreadMinimap } from './conversation/ThreadMinimap'
import { ThreadScrollControls } from './conversation/ThreadScrollControls'
import { TurnsPicker } from './conversation/TurnsPicker'
import { useConversationActions } from './conversation/use-conversation-actions'
import { useConversationDialogs } from './conversation/use-conversation-dialogs'
import { useCaretOnOpening, useConversationKeys } from './conversation/use-conversation-keys'
import { useConversationSignals, useThreadModel } from './conversation/use-thread-model'
import { PlainThreadProvider } from '../lib/plain-thread'
import { useThreadPlacement } from './conversation/use-thread-placement'
import { messageInView, useThreadPositioning } from './conversation/use-thread-positioning'
import { useThreadWindow } from './conversation/use-thread-window'
import { useReadingBars } from './conversation/use-reading-bars'
import { useTurnNavigation } from './conversation/use-turn-navigation'
import { queryKeys } from '../lib/query-keys'
import { hasChanges } from '../lib/checkpoints'
import { ThreadScrollContext } from '../lib/use-thread-scroll'
import { usePhoneLayout } from '../lib/viewport'
import { ConversationBar } from '../components/phone/ConversationBar'
import { RenameSession } from '../components/phone/RenameSession'
import { SessionLine } from '../components/phone/SessionLine'
import { SessionSheet } from '../components/phone/SessionSheet'
import { clearBars, ThreadDock } from './conversation/ThreadDock'

/** All it opens over itself, right behind its first picture. */
const ConversationDialogs = lazyPage(() => import('./conversation/ConversationDialogs').then((module) => ({ default: module.ConversationDialogs })), { frame: Nothing, ready: true })
const VoiceMode = lazyWithReload(() => import('../components/voice/VoiceMode'))

function showCard(): void {
  setPanelTab('card')
  setPanelOpen(true)
}

/** The conversation shown in a window over another page, whose address is not the conversation's. */
interface ConversationForeground {
  /** As the page listed it, to show at once. */
  conversation: ConversationDto
  close: () => void
  /** The thread is in place and can be looked at. */
  placed: () => void
}

/**
 * The conversation screen. Logic lives in the `conversation/` hooks, called in the order their
 * layout effects must run: placement, window, turn navigation, then positioning.
 */
export function ConversationPage({ foreground }: { foreground?: ConversationForeground }) {
  const t = useTranslate()
  const features = useFeatures()
  const { conversationId: routeId, projectId } = useParams()
  const conversationId = foreground?.conversation.id ?? routeId
  const location = useLocation()
  const navigate = useNavigate()
  // Draft passed by a fork: the cut message returns to the composer.
  const draft = (useLocation().state as { draft?: string } | null)?.draft ?? ''
  const queryClient = useQueryClient()
  const { data: user } = useCurrentUser()
  // Already loaded for the sidebar: the row draws the page at once while the conversation's own
  // read is on the way, and tells a fork's origin without an extra request.
  const { data: allConversations } = useAllConversations()
  const listed = foreground?.conversation ?? allConversations?.find((entry) => entry.id === conversationId)
  const { data: read, isPending: conversationPending, isPlaceholderData, error: conversationError, refetch: reloadConversation } = useConversation(conversationId, listed)
  // Out of the server's reach, the row still shows what this device holds of the conversation.
  const conversation = read ?? (isNotFound(conversationError) ? undefined : listed)
  const fromList = isPlaceholderData || !read
  // In a window there is no address to follow, only the place the conversation had a moment ago.
  const inForeground = foreground !== undefined
  const lastPlace = useRef<string | null>(null)
  useEffect(() => {
    // A row read on the device may predate a move: only the server's answer changes the address.
    if (!conversation || (fromList && !inForeground)) return
    const place = conversationPath(conversation)
    const from = inForeground ? lastPlace.current ?? place : location.pathname
    lastPlace.current = place
    if (from === place) return
    // Old project URLs and agent-triggered moves follow the same stable conversation ID.
    if (!inForeground) navigate(place + location.search + location.hash, { replace: true })
    refreshFileLinks(conversation.id)
    // A conversation's own scope is its bare id (`encodeScope`).
    const scope = conversation.id
    for (const queryKey of [
      queryKeys.tree.ofScope(scope), queryKeys.treeSearch.ofScope(scope), queryKeys.commits.ofScope(scope),
      // Read by a single module each, so not shared families.
      ['tree-content', scope], ['git', scope],
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }, [inForeground, conversation, fromList, location.pathname, location.search, location.hash, navigate, queryClient])
  const notable = Math.max(listed?.lastNotableSeq ?? 0, conversation?.lastNotableSeq ?? 0)
  const stream = useWithOutbox(conversationId, useChatStream(conversationId, conversation?.status ?? 'idle', notable))
  // ↑ in the composer: the user's own messages, sent or still queued. Rebuilt with each streamed
  // row, shared while equal: a new list would redraw the memoized composer at every beat.
  const history = useStructuralSharing(useMemo(() => messageHistory(stream.state.items, stream.state.queued), [stream.state.items, stream.state.queued]))
  // Viewing the page counts as reading: the sidebar need not flag what is already visible.
  //
  // The row's `seq` takes precedence over the folded thread: opening a conversation
  // acknowledges all of it, not just what has arrived. Journal loading is paginated,
  // and relying on it marked a short visit to a long thread as read only through
  // the first page, leaving it unread. The thread takes over once it advances
  // past the row, since it progresses during a turn.
  const knownSeq = Math.max(conversation?.lastSeq ?? 0, stream.state.lastSeq)
  useTrackRead(conversationId, knownSeq)
  // The catalog carries account type, determining whether a monetary amount is meaningful.
  // Like all hooks, keep this before the first early return. Probing starts the CLI
  // server-side, so only probe the conversation's agent.
  const { refusal, usable } = useConversationAgent(conversation?.agent)
  const { data: catalog } = useAgentModels(conversation?.agent ?? 'claude', usable)
  const turnOpen = stream.status === 'running' || stream.status === 'awaiting_input'
  const mentionable = useMentionableAgents(conversation?.agent ?? 'claude', Boolean(conversation))
  const capabilities = useAgentCapabilities(conversation?.agent)
  const { data: worktrees } = useWorktrees(conversation?.projectId)

  const scroller = useRef<HTMLDivElement>(null)
  const placement = useThreadPlacement(conversationId)
  const { thread, placed, slowReplay } = placement
  const onPlaced = foreground?.placed
  useEffect(() => { if (placed) onPlaced?.() }, [placed, onPlaced])

  // The welcome conversation shows what the agent says, not how it works (`usePlainThread`).
  const plain = conversation?.welcome === true
  const modelStandIn = useModelStandIn(conversationId, stream.state.modelFallback)
  // Someone who is not technical keeps the simple composer everywhere; their threads follow the
  // display defaults of their profile instead (`appearance-sync`), which they can change.
  const novice = useWelcomeProfile() === 'nonTechnical'
  const { turns, rows, subAgents, workflowTasks, runningSubAgents, background, loops, now } = useThreadModel(stream, plain)
  // Read through the schema rather than casting: configurations saved before new
  // fields gain defaults rather than arriving with holes.
  // Declared here, not after early returns as before: the signal row needs it,
  // and hooks cannot be declared farther down.
  const { config, error: configError, change: updateConfig, retry: retryConfig, flush: flushConfig } = useConversationConfig(conversation)
  const { billingAccount, signals } = useConversationSignals({
    conversation, config, catalog, stream, runningSubAgents, background, loops, now,
  })
  const dialogs = useConversationDialogs()
  const { findOpen, setFindOpen, turnsOpen, setTurnsOpen, setSideQuestionOpen, setGoalOpen } = dialogs
  // The next session opens without the previous one's side question or goal editor.
  useEffect(() => {
    setSideQuestionOpen(false)
    setGoalOpen(false)
  }, [conversationId, setSideQuestionOpen, setGoalOpen])
  const actions = useConversationActions({ conversationId, projectId: conversation?.projectId, stream, knownSeq, flushConfig })
  const voice = useVoiceTarget(conversationId)

  const { view, reveal, loadEarlier, growWindowTo } = useThreadWindow({ conversationId, rows, findOpen, turnsOpen, stream, thread })
  const earlierOnServer = stream.hasMore && !stream.error
  const { turnAnchors, flashed, setFlashed, jumpToTurn, currentTurn, step } = useTurnNavigation({
    thread, turns, view, reveal, loadEarlier, hasMore: earlierOnServer,
  })
  const showSentMessage = useThreadPositioning({
    scroller, conversationId, conversation, stream, placement, growWindowTo, setFlashed, fromEnd: inForeground,
  })

  // On a phone the header and the toolbar are other components, over the same thread and composer.
  const phone = usePhoneLayout()
  const { step: doing, activity } = useTurnStep(stream.state, {
    starting: stream.status === 'running' && !stream.state.turnRunning, plain, word: useRunningToolLabel(),
  })
  const concentration = useConcentration()
  const statusBar = useStatusBar()
  // Context on the status line takes the composer gauge's place, except in a phone's concentration
  // mode, which hides the line and would otherwise leave no gauge at all.
  const contextInBar = !(phone && concentration) && statusBar.items.some((item) => item.key === 'context' && item.on)
  const panel = usePanelPresence()
  const panelLayout = usePanelLayout()
  const panelTab = usePanelTab()
  const { data: projects, isPending: projectsPending } = useProjects()
  // The entire thread accepts files, not just the composer: users drop screenshots
  // onto the conversation, and aiming for a 40-pixel-high field is difficult
  // with either touch or a mouse.
  const drop = useFileDrop(conversation !== undefined && conversation.userId === user?.id)

  /** The message being read as the search closes, and its place on the screen. */
  const found = useRef<{ element: Element; top: number } | null>(null)
  const closeSearch = () => {
    const read = messageInView(thread)
    // The search had every row mounted: those above the message found leave, not that one.
    if (read) growWindowTo(read.seq)
    found.current = read && { element: read.element, top: read.element.getBoundingClientRect().top }
    // Before its field goes, and the focus with it.
    if (!phone) focusComposer(page.current)
    setFindOpen(false)
  }
  const searching = useRef({ findOpen, closeSearch })
  searching.current = { findOpen, closeSearch }
  /** The key of the bar, which is memoized: the same function whatever is open. */
  const toggleSearch = useCallback(() => {
    if (searching.current.findOpen) searching.current.closeSearch()
    else setFindOpen(true)
  }, [setFindOpen])
  // The header and the composer come back: the lines being read stay where they were between them.
  useLayoutEffect(() => {
    const read = found.current
    found.current = null
    const box = scroller.current
    if (findOpen || !box || !read?.element.isConnected) return
    clearBars(box)
    thread.toScreen(read.element, read.top)
  }, [findOpen, scroller, thread])

  /**
   * Thread search takes over the browser's search shortcut.
   *
   * Expected app behavior: native search cannot count or navigate occurrences within an
   * independently scrolling container. Browser search remains accessible through its menu.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!answers(event, 'find')) return

      // Within the panel, the editor should search its file: without this division,
      // the shortcut opened both searches simultaneously.
      // Use `data-panel`, not translated `aria-label`: changing language must not
      // break detection.
      const target = event.target
      if (target instanceof Element && target.closest('[data-panel="workspace"]')) return

      event.preventDefault()
      setFindOpen(true)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setFindOpen])

  /**
   * Catch up on turns performed in the Claude Code CLI outside Sillage.
   *
   * The CLI always rereads the full transcript, but the journal is a separate copy: without
   * catch-up on opening, sessions continued in a terminal would appear truncated here.
   * Recovered events arrive through the WebSocket subscription like live events, requiring no
   * reload.
   */
  const resync = capabilities.resyncSessions
  useEffect(() => {
    if (!conversationId || !conversation?.isOwner || !resync) return
    syncClaudeConversation(conversationId).catch((err: unknown) => {
      // Failed catch-up does not prevent conversation use, but hiding it would make
      // apparently incomplete threads impossible to diagnose.
      console.error('Resynchronisation du transcript CLI impossible :', err)
    })
  }, [conversationId, conversation?.isOwner, resync])

  // Spawn calls exist only within their thread: retaining selection across conversations
  // would open the panel on a nonexistent sub-agent.
  useEffect(() => clearSubAgent, [conversationId])

  // The title lives in the conversation row, not the journal: reread it at turn end,
  // when the CLI may have suggested one.
  useEffect(() => {
    if (!stream.state.turnRunning && conversationId) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation.detail(conversationId) })
    }
  }, [stream.state.turnRunning, conversationId, queryClient])

  // Also refresh the header branch, but only after a live turn: a checkout may have
  // changed it. Cached state suffices on opening; rereading every project's git
  // state on each navigation would be needless overhead.
  const turnWasRunning = useRef(false)
  useEffect(() => {
    if (turnWasRunning.current && !stream.state.turnRunning) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.worktrees.root() })
    }
    turnWasRunning.current = stream.state.turnRunning
  }, [stream.state.turnRunning, queryClient])

  // What the memoized composer and side panel receive, stable across a streamed reply's beats: a
  // new function or footer element at each render would redraw them with every one.
  const { setUsageOpen, setMetaOpen, setCardLinkOpen } = dialogs
  const page = useRef<HTMLDivElement>(null)
  const closeAside = useCallback(() => {
    // Its field has the focus, which would fall on whatever comes first in the page.
    if (page.current?.querySelector('[data-side-question]')?.contains(document.activeElement)) focusComposer(page.current)
    setSideQuestionOpen(false)
  }, [setSideQuestionOpen])
  const openUsage = useCallback(() => setUsageOpen(true), [setUsageOpen])
  const openDetails = useCallback(() => setMetaOpen(true), [setMetaOpen])
  const changeCard = useCallback(() => setCardLinkOpen(true), [setCardLinkOpen])
  const interrupt = useCallback(async () => {
    if (!conversationId) return
    try {
      await interruptConversation(conversationId)
    } catch (error) {
      // The turn goes on, and only the state of the connection says why.
      if (outOfReach(error)) {
        wsClient.reportUnreachable()
        wsClient.check()
      }
      throw error
    }
  }, [conversationId])
  // What was just sent must be seen, wherever the thread was being read.
  const { send: sendMessage, steer: steerMessage } = actions
  const send = useCallback<typeof sendMessage>((...message) => {
    showSentMessage()
    return sendMessage(...message)
  }, [showSentMessage, sendMessage])
  const steer = useCallback<typeof steerMessage>((...message) => {
    showSentMessage()
    return steerMessage(...message)
  }, [showSentMessage, steerMessage])
  const statusStream = useStatusStream(stream)
  // A phone has a line of its own for all of it, but in concentration. On a larger screen the line under
  // the composer says the one state of the session: here stands what goes on beside it.
  const besides = useMemo(() => phone ? (concentration ? signals : []) : togetherSignals(signals), [phone, concentration, signals])
  const signalRow = useMemo(() => besides.length > 0 ? <SignalRow signals={besides} onSelect={showAgentList} /> : null, [besides])
  const footer = useMemo(() => conversation ? (
    <ConversationStatusBar
      conversation={conversation}
      stream={statusStream}
      config={config}
      runningSubAgents={runningSubAgents}
      background={background}
      items={statusBar.items}
      plain={plain || novice}
      onOpenUsage={openUsage}
      onOpenDetails={openDetails}
    />
  ) : null, [conversation, statusStream, config, runningSubAgents, background, statusBar.items, plain, novice, openUsage, openDetails])

  const rename = useCallback(() => dialogs.setRenameOpen(true), [dialogs])
  useReadingBars(thread, scroller, conversationId, !phone || concentration || findOpen || voice !== null || dialogs.sideQuestionOpen
    || signals.some((signal) => signal.kind !== 'queued' && (signal.family === 'awaiting' || signal.family === 'broken')))
  const { again, goToRequest } = useConversationKeys({
    enabled: !phone && conversation !== undefined, scroller, thread, onStop: interrupt,
    canStop: turnOpen && conversation?.userId === user?.id && !inForeground,
  })
  useCaretOnOpening(conversationId, page, !phone && conversation !== undefined && config !== null)
  // While a turn runs, Escape is what stops it.
  useConcentrationEscape(concentration && !phone && !turnOpen)
  const turnNow = useMemo(() => ({ signals, step: doing, again, goToRequest }), [signals, doing, again, goToRequest])
  /** Project sessions a discussion led to. */
  const linked = useMemo(
    () => conversation && !conversation.projectId ? allConversations?.filter((entry) => entry.handoffFromId === conversation.id && entry.projectId) ?? [] : [],
    [conversation, allConversations],
  )

  // Prepared continuations must show their context before the first message.
  const emptyThread = stream.confirmed && stream.state.items.length === 0
  const handoff = useHandoff(conversationId, (dialogs.metaOpen || emptyThread) && Boolean(conversation?.handoffFromId))

  // `config` is null exactly when the conversation is, but the type system does not
  // know it: include it in the guard instead of forcing it later.
  if (!conversationId) return null
  if (conversationPending) return <ConversationLoading />
  if (!conversation && isNotFound(conversationError)) {
    return <PageNotFound title={t('conversation.notFound')} back={{ to: newConversationPath(projectId ?? null), label: t('draft.title') }} />
  }
  if (!conversation) return <PageLoadError retry={() => reloadConversation()} />
  if (!config) return null

  const isOwner = conversation.userId === user?.id
  const cardShown = panel.open && panelTab === 'card' && Boolean(conversation.card)
  // Steering requires an open turn and a capable CLI: offering it elsewhere would
  // advertise an action the server rejects.
  const canSteer =
    isOwner &&
    capabilities.steer &&
    (stream.status === 'running' || stream.status === 'awaiting_input')
  const worktree = worktrees?.find((entry) => entry.id === conversation.worktreeId)
  const project = projects?.find((entry) => entry.id === conversation.projectId)
  const origin = conversation.forkedFromId
    ? allConversations?.find((entry) => entry.id === conversation.forkedFromId)
    : undefined
  const continued = conversation.handoffFromId
    ? allConversations?.find((entry) => entry.id === conversation.handoffFromId)
    : undefined

  const canCompact = isOwner && capabilities.compact && features('compact')
  const compactBusy = actions.compacting || stream.state.compacting
  const canMove = isOwner && !conversation.welcome && !conversation.scheduleId && !conversation.benchmarkId
  // Spends the owner's quota and may resume their CLI, like a message.
  // The installed release decides: OpenCode 1.x has no side questions, so none is offered.
  const canAskAside = isOwner && capabilities.sideQuestion && features('sideQuestion')
  const goalThread = stream.state.agentSessionId
  const canManageGoal = isOwner && !!goalThread && !conversation.welcome && !conversation.scheduleId && !conversation.benchmarkId
    && capabilities.threadGoal && features('threadGoals')
  /** What the toolbar's buttons need, wherever they stand. */
  const tools = {
    conversation, isOwner, canCompact, compactBusy, canMove, canAskAside, canManageGoal, idle: stream.status === 'idle',
    cardShown, showCard, compact: actions.compact, dialogs, windowed: inForeground,
  }

  // Spoken words join the current turn when the CLI can take them. A turn that ended meanwhile
  // is not an error: they start the next one.
  const speak = async (text: string, clientMessageId: string) => {
    if (canSteer) {
      try {
        return await actions.steerNow(text, clientMessageId, true)
      } catch (err) {
        if (!(err instanceof ApiRequestError) || err.code !== 'steer_unavailable') throw err
        clientMessageId = uuidv4()
      }
    }
    await actions.sendNow(text, clientMessageId, true)
  }

  // `relative` anchors the back-to-bottom button; height excludes the shell's mobile
  // header, absent on desktop.
  return (
    // This conversation's workspace resolves paths mentioned in the thread: it, not
    // the project, determines what relative paths mean when the conversation runs
    // inside a worktree.
    <FileLinkContext.Provider value={conversationId}>
    <PlainThreadProvider value={plain}>
    {/* Thread `card:12` references identify this project's board cards. */}
    <CardRefContext.Provider value={conversation.projectId}>
    {/* `overflow-clip`, not `hidden`: hidden containers remain programmatically scrollable. An editor revealing a line while the panel slid out shifted the container, leaving the panel clipped on the left. */}
    <div ref={panelLayout.containerRef} className={cx("relative flex h-full overflow-clip", concentration && "sg-concentration")}>
      <div
        ref={page}
        className={cx(
          // `@container`: the ruler and composer settings collapse according to actual
          // thread width, not window width, which does not account for
          // the sidebar.
          // `h-full`: height comes from the root layer, which already follows the visual
          // viewport. Local calculation would duplicate shell knowledge.
          '@container/thread keyboard-glide relative flex h-full min-w-0 flex-1 flex-col', phone ? 'screen' : 'pb-safe',
        )}
        data-screen={phone ? '' : undefined}
        data-conversation-page={conversationId}
        data-finding={findOpen ? '' : undefined}
        {...drop.handlers}
      >
        {/*
         * Drop overlay without pointer capture: an interactive layer would interrupt the drag
         * it announces.
         */}
        {drop.dragging ? (
          <div
            className={cx(
              'pointer-events-none absolute inset-2 z-30 flex items-center justify-center',
              'rounded-xl border-2 border-dashed border-accent bg-canvas/80 text-sm text-accent',
            )}
          >
            {t('conversation.drop.attach')}
          </div>
        ) : null}

        {canManageGoal && goalThread && dialogs.goalOpen ? (
          <ThreadGoalDialog key={conversationId} conversationId={conversationId} threadId={goalThread} onClose={() => setGoalOpen(false)} />
        ) : null}
        <ConversationCommands
          conversationId={conversationId}
          conversation={conversation}
          status={stream.status}
          isOwner={isOwner}
          canCompact={canCompact}
          compactBusy={compactBusy}
          canMove={canMove}
          canAskAside={canAskAside}
          canManageGoal={canManageGoal}
          turnOpen={turnOpen}
          lastChangeKey={stream.state.checkpoints.findLast(hasChanges)?.key ?? null}
          compact={actions.compact}
          showCard={showCard}
          dialogs={dialogs}
        />

        {phone ? <>
          <ConversationBar conversation={conversation} project={project} signals={signals} concentration={concentration} onRename={rename} onClose={foreground?.close} />
          <SessionSheet
            {...tools}
            key={conversation.id}
            project={project}
            canClean={project?.isOwner ?? false}
            signals={signals}
            stream={statusStream}
            config={config}
            onConfigChange={updateConfig}
            appliedConfig={stream.appliedConfig}
            modelStandIn={modelStandIn}
            agentOptions={stream.state.agentOptions}
            usable={usable}
            mcpInventory={stream.state.mcp}
            commands={stream.state.commands}
            skills={stream.state.skills}
            runningSubAgents={runningSubAgents}
            background={background}
            linked={linked}
            plain={plain || novice}
          />
          <RenameSession conversation={conversation} open={dialogs.renameOpen} onOpenChange={dialogs.setRenameOpen} />
        </> : (
        <ConversationHeader
          {...tools}
          project={project}
          projectPending={projectsPending}
          worktree={worktree}
          canClean={project?.isOwner ?? false}
          linked={linked}
          onFind={toggleSearch}
          onClose={foreground?.close}
        />
        )}

        <ConversationDialogs
          conversationId={conversationId}
          conversation={conversation}
          config={config}
          isOwner={isOwner}
          state={stream.state}
          worktree={worktree}
          origin={origin}
          continued={continued}
          handoff={handoff.data}
          billingAccount={billingAccount}
          showCard={showCard}
          forking={actions.forking}
          forkTarget={actions.forkTarget}
          setForkTarget={actions.setForkTarget}
          fork={actions.fork}
          dialogs={dialogs}
        />

        <ThreadSearch
          scroller={scroller}
          thread={thread}
          open={findOpen}
          onClose={closeSearch}
          revision={stream.state.lastSeq + stream.state.items.length}
          loading={(stream.hasMore && !stream.error) || stream.loadingOlder}
        />

        {turnsOpen ? <TurnsPicker turns={turns} currentTurn={currentTurn} onPick={jumpToTurn} onClose={() => setTurnsOpen(false)} /> : null}

        {/*
         * Positioning context for the waiting indicator: inside the thread, it would align with
         * content and move offscreen once content exceeds viewport height.
         */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {!placed && slowReplay ? (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <ThreadLoading label={t('conversation.loading')} />
            </div>
          ) : null}

          <div
            ref={scroller}
            data-thread-scroller
            data-lowers-keyboard
            className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            {/*
             * Only the side ruler needs gutters, and only where visible. Keep them symmetrical
             * to center the thread. No right reservation: navigation arrows sit above the
             * composer outside the thread.
             */}
            {/*
             * Hidden, not unmounted, until positioned: placement needs measured heights,
             * unavailable outside layout. Fade in, disappear immediately: on conversation
             * switches, the disappearing thread is the previous one.
             */}
            <ThreadScrollContext.Provider value={thread}>
            <ConversationThreadContent
              conversationId={conversationId}
              conversation={conversation}
              stream={stream}
              placed={placed}
              actionError={actions.actionError}
              emptyThread={emptyThread}
              handoff={handoff}
              // Starting an empty handoff is one intent for the lifetime of this conversation.
              onStartContinuation={() => actions.sendNow(t('conversation.continuation.prompt'), conversation.id)}
              view={view}
              showEarlier={loadEarlier}
              workflowTasks={workflowTasks}
              revealTools={findOpen}
              isOwner={isOwner}
              canSteer={canSteer}
              forking={actions.forking}
              onFork={plain ? undefined : actions.setForkTarget}
              flashed={flashed}
              turnAnchors={turnAnchors}
              onRestoreCheckpoint={dialogs.setRestoreTarget}
              // Keep the current step where the reader is looking, even when the status line is far below.
              activity={activity}
              concentration={concentration}
            />
            </ThreadScrollContext.Provider>
          </div>

          {/* Says the thread goes on under the composer. Beside it: a mask on what scrolls is redrawn at every frame. */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-linear-to-t from-canvas to-transparent phone:hidden" />

          {/*
           * Place within the thread area, not the whole column: centering on the column moved
           * it beneath the growing composer. Show it with the thread too: a ruler filling
           * beside an empty thread reveals the construction hidden by masking.
           */}
          {placed && !concentration ? (
            <ThreadMinimap
              thread={thread}
              turns={turns}
              turnAnchors={turnAnchors}
              agentLabel={agentLabel(conversation.agent)}
              onJump={jumpToTurn}
            />
          ) : null}
        </div>

        <TurnNowContext.Provider value={turnNow}>
        <ThreadDock scroller={scroller}>
        {voice && isOwner ? (
          <Suspense fallback={null}>
            <VoiceMode
              target={voice}
              conversationId={conversationId}
              projectId={conversation.projectId}
              title={conversation.title}
              state={stream.state}
              loaded={stream.confirmed}
              running={turnOpen}
              activity={activity}
              send={speak}
              onInterrupt={interrupt}
            />
          </Suspense>
        ) : null}

        {/*
         * Scroll controls sit immediately above the variable-height composer: `bottom-full`
         * anchors them without a fixed offset.
         */}
        <div className="relative shrink-0 phone:in-data-finding:hidden">
          {placed ? (
            <ThreadScrollControls
              // Beside the composer, which has the bare identifier for key.
              key={`controls:${conversationId}`}
              thread={thread}
              lastSeq={stream.state.lastSeq}
              turnCount={turns.length}
              earlier={view.hidden > 0 || earlierOnServer}
              onStep={step}
              searching={findOpen}
              concentration={concentration}
            />
          ) : null}

          {/* Beside the thread, never in it: the answer must not read as part of the conversation. Over it on a larger screen, which it never resizes. */}
          {canAskAside && dialogs.sideQuestionOpen ? (
            <div className={phone ? 'mx-auto sg-conversation-width px-1.5' : 'aside-place'}>
              <SideQuestionPanel key={conversationId} conversationId={conversationId} onClose={closeAside} />
            </div>
          ) : null}

          {isOwner ? (
            <div className={phone ? 'mx-auto sg-conversation-width px-1.5' : 'composer-dock'}>
              <AgentDefaultOfferBar conversationId={conversationId} />
            </div>
          ) : null}
          {/* The field stays open: the server decides, and what is typed is not lost. */}
          {isOwner && refusal ? !phone ? (
            <div className="composer-dock pb-2"><ThreadStrip role="status" tone="caution" icon={<TriangleAlert size={16} />}>{refusal}</ThreadStrip></div>
          ) : (
            <div className="px-3 pb-2">
              <div className="mx-auto sg-conversation-width px-1.5"><Banner tone="caution">{refusal}</Banner></div>
            </div>
          ) : null}

          {/* Gone while one types, when the field needs its room and says the model by itself. */}
          {phone && !concentration ? (
            <div className="keyboard-fold keyboard-fold-only mx-auto sg-conversation-width"><div><SessionLine {...tools} project={project} signals={signals} stream={statusStream} /></div></div>
          ) : null}

          <Composer
            key={conversationId}
            initialText={draft}
            draftKey={conversationId}
            config={config}
            status={stream.status}
            disabled={!isOwner}
            probeModels={usable}
            context={contextInBar ? null : stream.state.context}
            plain={plain || novice}
            onSteer={canSteer ? steer : undefined}
            onSend={send}
            agents={mentionable}
            onCommand={actions.runCommand}
            onInterrupt={interrupt}
            turnStartedAt={stream.state.turnStartedAt}
            onConfigChange={updateConfig}
            configError={configError?.message}
            onConfigRetry={retryConfig}
            mcpInventory={stream.state.mcp}
            commands={stream.state.commands}
            skills={stream.state.skills}
            appliedConfig={stream.appliedConfig}
            modelStandIn={modelStandIn}
            agentOptions={stream.state.agentOptions}
            projectId={conversation.projectId}
            worktreeId={conversation.worktreeId}
            history={history}
            signalRow={signalRow}
            footer={phone ? null : footer}
          />
        </div>
        </ThreadDock>
        </TurnNowContext.Provider>
      </div>

      <ConversationSidePanel
        conversationId={conversationId}
        conversation={conversation}
        worktree={worktree}
        stream={stream}
        isOwner={isOwner}
        subAgents={subAgents}
        background={background}
        workflowTasks={workflowTasks}
        panel={panel}
        panelLayout={panelLayout}
        onChangeCard={changeCard}
      />
    </div>
    </CardRefContext.Provider>
    </PlainThreadProvider>
    </FileLinkContext.Provider>
  )
}

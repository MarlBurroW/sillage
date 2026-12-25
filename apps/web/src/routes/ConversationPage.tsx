import { isNotFound, PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import { conversationPath, isAcpAgent, newConversationPath, type ConversationDto } from '@sillage/protocol'
import { agentLabel } from '../lib/agent-identities'
import { useConcentration } from '../lib/concentration'
import { ThreadLoading } from '../components/ThreadLoading'
import { Suspense, useCallback, useEffect, useMemo, useRef } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ApiRequestError } from '../lib/api'
import { refreshFileLinks } from '../lib/file-links'
import { Composer } from '../components/chat/Composer'
import { AgentDefaultOfferBar } from '../components/chat/AgentDefaultControls'
import { ConversationStatusBar } from '../components/chat/status-bar/ConversationStatusBar'
import { ConversationMinimap } from '../components/chat/ConversationMinimap'
import { ConversationWorktreeBar } from '../components/chat/ConversationWorktreeBar'
import { ThreadSearch } from '../components/chat/ThreadSearch'
import { SideQuestionPanel } from '../components/chat/SideQuestionPanel'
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
import { describeActivity } from '../lib/chat-fold'
import { useRunningToolLabel } from '../lib/tool-style'
import { messageHistory } from '../lib/turns'
import { SignalRow } from '../components/chat/Signals'
import { useChatStream } from '../lib/use-chat-stream'
import { uuidv4 } from '../lib/uuid'
import { useVoiceTarget } from '../lib/voice/target'
import { useWorktrees } from '../lib/worktrees'
import { useStatusBar } from '../lib/status-bar'
import { useStatusStream } from '../lib/status-data'
import { useStructuralSharing } from '../lib/structural-sharing'
import { useFeatures } from '../lib/features'
import { useWelcomeProfile } from '../lib/welcome'
import { ConversationCommands } from './conversation/ConversationCommands'
import { ConversationDialogs } from './conversation/ConversationDialogs'
import { ConversationHeader } from './conversation/ConversationHeader'
import { ConversationSidePanel } from './conversation/ConversationSidePanel'
import { ConversationThreadContent } from './conversation/ConversationThreadContent'
import { ThreadScrollControls } from './conversation/ThreadScrollControls'
import { useConversationActions } from './conversation/use-conversation-actions'
import { useConversationDialogs } from './conversation/use-conversation-dialogs'
import { useConversationSignals, useThreadModel } from './conversation/use-thread-model'
import { PlainThreadProvider } from '../lib/plain-thread'
import { scrollToBottom, useThreadPlacement } from './conversation/use-thread-placement'
import { useThreadPositioning } from './conversation/use-thread-positioning'
import { useThreadWindow } from './conversation/use-thread-window'
import { useTurnNavigation } from './conversation/use-turn-navigation'
import { queryKeys } from '../lib/query-keys'
import { hasChanges } from '../lib/checkpoints'

const VoiceMode = lazyWithReload(() => import('../components/voice/VoiceMode'))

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
  const { data: conversation, isPending: conversationPending, error: conversationError, refetch: reloadConversation } = useConversation(conversationId, foreground?.conversation)
  // In a window there is no address to follow, only the place the conversation had a moment ago.
  const inForeground = foreground !== undefined
  const lastPlace = useRef<string | null>(null)
  useEffect(() => {
    if (!conversation) return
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
  }, [inForeground, conversation, location.pathname, location.search, location.hash, navigate, queryClient])
  const stream = useChatStream(conversationId, conversation?.status ?? 'idle')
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
  useTrackRead(conversationId, Math.max(conversation?.lastSeq ?? 0, stream.state.lastSeq))
  // The catalog carries account type, determining whether a monetary amount is meaningful.
  // Like all hooks, keep this before the first early return. Probing starts the CLI
  // server-side, so only probe the conversation's agent.
  const { refusal, usable } = useConversationAgent(conversation?.agent)
  const { data: catalog } = useAgentModels(conversation?.agent ?? 'claude', usable)
  const mentionable = useMentionableAgents(conversation?.agent ?? 'claude', Boolean(conversation))
  const capabilities = useAgentCapabilities(conversation?.agent)
  const { data: worktrees } = useWorktrees(conversation?.projectId)
  // Already loaded for the sidebar: fork origin is available without an extra
  // request.
  const { data: allConversations } = useAllConversations()

  const scroller = useRef<HTMLDivElement>(null)
  const placement = useThreadPlacement(scroller, conversationId)
  const { placed, stuckToBottom, setStuckToBottom, slowReplay } = placement
  const onPlaced = foreground?.placed
  useEffect(() => { if (placed) onPlaced?.() }, [placed, onPlaced])

  // The welcome conversation shows what the agent says, not how it works (`usePlainThread`).
  const plain = conversation?.welcome === true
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
  const { findOpen, setFindOpen, setSideQuestionOpen } = dialogs
  // A side question belongs to one session: the next one opens without the panel.
  useEffect(() => setSideQuestionOpen(false), [conversationId, setSideQuestionOpen])
  const actions = useConversationActions({ conversationId, projectId: conversation?.projectId, flushConfig })
  const voice = useVoiceTarget(conversationId)

  const { view, scrollAnchor, reveal, showEarlier, growWindowTo } = useThreadWindow({
    conversationId, rows, findOpen, stream, scroller,
  })
  const { turnAnchors, visibleTurns, flashed, setFlashed, syncVisibleTurns, jumpToTurn, step } = useTurnNavigation({
    scroller, turns, view, reveal, scrollAnchor, items: stream.state.items, lastSeq: stream.state.lastSeq,
  })
  const { onScroll } = useThreadPositioning({
    scroller, conversationId, conversation, stream, placement, growWindowTo, syncVisibleTurns, setFlashed, fromEnd: inForeground,
  })

  const runningTool = useRunningToolLabel()
  const activity = plain ? (stream.state.turnRunning ? t('activity.writing') : null) : describeActivity(stream.state, runningTool)
  const concentration = useConcentration()
  const statusBar = useStatusBar()
  // Context on the status line takes the composer gauge's place, except in concentration mode,
  // which hides the line and would otherwise leave no gauge at all.
  const contextInBar = !concentration && statusBar.items.some((item) => item.key === 'context' && item.on)
  const panel = usePanelPresence()
  const panelLayout = usePanelLayout()
  const panelTab = usePanelTab()
  const { data: projects, isPending: projectsPending } = useProjects()
  // The entire thread accepts files, not just the composer: users drop screenshots
  // onto the conversation, and aiming for a 40-pixel-high field is difficult
  // with either touch or a mouse.
  const drop = useFileDrop(conversation !== undefined && conversation.userId === user?.id)

  /**
   * Thread search takes over the browser's search shortcut.
   *
   * Expected app behavior: native search cannot count or navigate occurrences within an
   * independently scrolling container. Browser search remains accessible through its menu.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f') return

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
  const openUsage = useCallback(() => setUsageOpen(true), [setUsageOpen])
  const openDetails = useCallback(() => setMetaOpen(true), [setMetaOpen])
  const changeCard = useCallback(() => setCardLinkOpen(true), [setCardLinkOpen])
  const interrupt = useCallback(() => {
    if (conversationId) void interruptConversation(conversationId)
  }, [conversationId])
  const statusStream = useStatusStream(stream)
  const signalRow = useMemo(() => signals.length > 0
    ? <SignalRow signals={signals} onSelect={showAgentList} />
    : null, [signals])
  const footer = useMemo(() => conversation ? (
    <ConversationStatusBar
      conversation={conversation}
      stream={statusStream}
      config={config}
      runningSubAgents={runningSubAgents}
      background={background}
      items={statusBar.items}
      onOpenUsage={openUsage}
      onOpenDetails={openDetails}
    />
  ) : null, [conversation, statusStream, config, runningSubAgents, background, statusBar.items, openUsage, openDetails])

  // Prepared continuations must show their context before the first message.
  const emptyThread = !stream.loading && stream.state.items.length === 0
  const handoff = useHandoff(conversationId, (dialogs.metaOpen || emptyThread) && Boolean(conversation?.handoffFromId))

  // `config` is null exactly when the conversation is, but the type system does not
  // know it: include it in the guard instead of forcing it later.
  if (!conversationId) return null
  if (conversationPending) return <PageLoading label={t('conversation.loading')} />
  if (!conversation && isNotFound(conversationError)) {
    return <PageNotFound title={t('conversation.notFound')} back={{ to: newConversationPath(projectId ?? null), label: t('draft.title') }} />
  }
  if (!conversation) return <PageLoadError retry={() => reloadConversation()} />
  if (!config) return null

  const isOwner = conversation.userId === user?.id
  const cardShown = panel.open && panelTab === 'card' && Boolean(conversation.card)
  const showCard = () => {
    setPanelTab('card')
    setPanelOpen(true)
  }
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
  const canMove = isOwner && Boolean(conversation.projectId) && !conversation.scheduleId && !conversation.benchmarkId
  // Spends the owner's quota and may resume their CLI, like a message.
  // The installed release decides: OpenCode 1.x has no side questions, so none is offered.
  const canAskAside = isOwner && capabilities.sideQuestion && features('sideQuestion')
  const turnOpen = stream.status === 'running' || stream.status === 'awaiting_input'

  // Spoken words join the current turn when the CLI can take them. A turn that ended meanwhile
  // is not an error: they start the next one.
  const speak = async (text: string, clientMessageId: string) => {
    if (canSteer) {
      try {
        return await actions.steer(text, [], [], [], clientMessageId, true)
      } catch (err) {
        if (!(err instanceof ApiRequestError) || err.code !== 'steer_unavailable') throw err
        clientMessageId = uuidv4()
      }
    }
    await actions.send(text, [], [], [], clientMessageId, true)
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
        className={cx(
          // `@container`: the ruler and composer settings collapse according to actual
          // thread width, not window width, which does not account for
          // the sidebar.
          // `h-full`: height comes from the root layer, which already follows the visual
          // viewport. Local calculation would duplicate shell knowledge.
          '@container/thread relative flex h-full min-w-0 flex-1 flex-col pb-safe',
        )}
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

        <ConversationCommands
          conversationId={conversationId}
          conversation={conversation}
          status={stream.status}
          isOwner={isOwner}
          canCompact={canCompact}
          compactBusy={compactBusy}
          canMove={canMove}
          canAskAside={canAskAside}
          turnOpen={turnOpen}
          lastChangeKey={stream.state.checkpoints.findLast(hasChanges)?.key ?? null}
          compact={actions.compact}
          showCard={showCard}
          dialogs={dialogs}
        />

        <ConversationHeader
          conversationId={conversationId}
          conversation={conversation}
          project={project}
          projectPending={projectsPending}
          worktree={worktree}
          worktreesLoaded={worktrees !== undefined}
          signals={signals}
          concentration={concentration}
          isOwner={isOwner}
          canCompact={canCompact}
          compactBusy={compactBusy}
          canMove={canMove}
          canAskAside={canAskAside}
          idle={stream.status === 'idle'}
          cardShown={cardShown}
          showCard={showCard}
          compact={actions.compact}
          panelReplaced={panelLayout.docked && panel.mounted}
          dialogs={dialogs}
          onClose={foreground?.close}
        />
        {!concentration && !conversation.projectId && allConversations?.some(entry => entry.handoffFromId === conversation.id && entry.projectId) ? <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2 text-xs text-ink-soft">
          <span>{t('discussions.project.linked')}</span>
          {allConversations.filter(entry => entry.handoffFromId === conversation.id && entry.projectId).map(entry => <Link key={entry.id} to={conversationPath(entry)} className="text-accent hover:underline">{entry.title}</Link>)}
        </div> : null}
        {!concentration ? <ConversationWorktreeBar key={conversation.id} conversation={conversation} canClean={project?.isOwner ?? false} /> : null}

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
          open={findOpen}
          onClose={() => setFindOpen(false)}
          revision={stream.state.lastSeq + stream.state.items.length}
          loading={(stream.hasMore && !stream.error) || stream.loadingOlder}
        />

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
            onScroll={onScroll}
            className="fade-bottom relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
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
            <ConversationThreadContent
              conversationId={conversationId}
              conversation={conversation}
              stream={stream}
              placed={placed}
              actionError={actions.actionError}
              emptyThread={emptyThread}
              handoff={handoff}
              // Starting an empty handoff is one intent for the lifetime of this conversation.
              onStartContinuation={() => actions.send(t('conversation.continuation.prompt'), [], [], [], conversation.id)}
              view={view}
              showEarlier={showEarlier}
              workflowTasks={workflowTasks}
              mayCollapseTools={!placed || stuckToBottom}
              revealTools={findOpen}
              isOwner={isOwner}
              canSteer={canSteer}
              forking={actions.forking}
              onFork={plain ? undefined : actions.setForkTarget}
              flashed={flashed}
              turnAnchors={turnAnchors}
              onRestoreCheckpoint={dialogs.setRestoreTarget}
              activity={activity}
              concentration={concentration}
            />
          </div>

          {/*
           * Place within the thread area, not the whole column: centering on the column moved
           * it beneath the growing composer. Show it with the thread too: a ruler filling
           * beside an empty thread reveals the construction hidden by masking.
           */}
          {placed && !concentration ? (
            <ConversationMinimap
              turns={turns}
              visibleIds={visibleTurns}
              agentLabel={agentLabel(conversation.agent)}
              onJump={jumpToTurn}
            />
          ) : null}
        </div>

        {voice && isOwner ? (
          <Suspense fallback={null}>
            <VoiceMode
              target={voice}
              conversationId={conversationId}
              added={isAcpAgent(conversation.agent)}
              projectId={conversation.projectId}
              title={conversation.title}
              state={stream.state}
              loaded={!stream.loading}
              running={turnOpen}
              activity={activity}
              send={speak}
              onInterrupt={interrupt}
            />
          </Suspense>
        ) : null}

        {/*
         * Scroll controls sit immediately above the variable-height composer: `bottom-full`
         * anchors them without a fixed offset. Useful only while detached from the bottom, so
         * hide them upon returning.
         */}
        <div className="relative shrink-0">
          {placed && !stuckToBottom ? (
            <ThreadScrollControls
              onBottom={() => {
                const node = scroller.current
                if (node) scrollToBottom(node)
                setStuckToBottom(true)
              }}
              turnCount={turns.length}
              onStep={step}
              concentration={concentration}
            />
          ) : null}

          {/*
           * Above the composer, not below: the last thing read before typing. Match composer
           * width to form one block. `TurnActivity` reports the same activity within the thread
           * but scrolls away; this row stays.
           */}
          {/* Beside the thread, never in it: the answer must not read as part of the conversation. */}
          {canAskAside && dialogs.sideQuestionOpen ? (
            <div className="mx-auto sg-conversation-width px-1.5">
              <SideQuestionPanel key={conversationId} conversationId={conversationId} onClose={() => dialogs.setSideQuestionOpen(false)} />
            </div>
          ) : null}

          {isOwner ? (
            <div className="mx-auto sg-conversation-width px-1.5">
              <AgentDefaultOfferBar conversationId={conversationId} />
            </div>
          ) : null}
          {/* The field stays open: the server decides, and what is typed is not lost. */}
          {isOwner && refusal ? (
            <div className="px-3 pb-2">
              <div className="mx-auto sg-conversation-width px-1.5"><Banner tone="caution">{refusal}</Banner></div>
            </div>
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
            onSteer={canSteer ? actions.steer : undefined}
            onSend={actions.send}
            agents={mentionable}
            onCommand={actions.runCommand}
            onInterrupt={interrupt}
            onConfigChange={updateConfig}
            configError={configError?.message}
            onConfigRetry={retryConfig}
            mcpInventory={stream.state.mcp}
            commands={stream.state.commands}
            skills={stream.state.skills}
            appliedConfig={stream.appliedConfig}
            agentOptions={stream.state.agentOptions}
            projectId={conversation.projectId}
            worktreeId={conversation.worktreeId}
            history={history}
            signalRow={signalRow}
            footer={footer}
          />
        </div>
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

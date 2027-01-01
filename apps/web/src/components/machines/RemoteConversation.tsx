import type { MachineActivity, MachinePage } from '@sillage/protocol'
import { useMutation } from '@tanstack/react-query'
import type { MessageItem } from '../../lib/chat-fold'
import { uuidv4 } from '../../lib/uuid'
import { RemoteContinuation, RemoteFork, RemoteHandoff } from './RemoteContinuation'
import { focusComposer } from '../../lib/composer-focus'
import { SideQuestionPanel } from '../windows'
import { useFeatures } from '../../lib/features'
import { Monitor, MoreHorizontal, SquareTerminal } from 'lucide-react'
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { stateOf, useMachineHost } from '../../lib/machine-thread-host'
import { useConcentration } from '../../lib/concentration'
import { useTranslate } from '../../lib/i18n'
import { useTrackRead } from '../../lib/reads'
import { useMachineMark } from '../../lib/machine-follow'
import { useNavModel } from '../nav/nav-model'
import { useMachineDelivery } from '../../lib/machine-delivery'
import { useModelStandIn } from '../../lib/model-fallback'
import { useRemoteComposer, type useMachineTimeline } from '../../lib/machines'
import type { Timeline } from '../../lib/machine-thread'
import type { RemoteLocation } from '../../lib/remote-path'
import { LinkedAgents } from '../../lib/machine-agents'
import { buildSignals } from '../../lib/signals'
import { ThreadDelivery, ThreadHost } from '../../lib/thread-host'
import { useRunningToolLabel } from '../../lib/tool-style'
import { TurnNowContext, useTurnStep } from '../../lib/turn-now'
import { ThreadScrollContext } from '../../lib/use-thread-scroll'
import { usePhoneLayout } from '../../lib/viewport'
import { ThreadDock } from '../../routes/conversation/ThreadDock'
import { ThreadMinimap } from '../../routes/conversation/ThreadMinimap'
import { TurnsPicker } from '../../routes/conversation/TurnsPicker'
import { useReadingDialogs } from '../../routes/conversation/use-conversation-dialogs'
import { actionView } from '../../lib/actions'
import { RemoteActionsContext } from '../../lib/machine-actions'
import { ActionChoice } from '../actions/ActionsLauncher'
import { actionTool, asideTool, compactTool, handoffTool, useReadingTools } from '../../routes/conversation/use-conversation-tools'
import { usePinnedConversationTools } from '../../routes/conversation/use-pinned-conversation-tools'
import { useThreadSearch } from '../../routes/conversation/use-thread-search'
import { ThreadScrollControls } from '../../routes/conversation/ThreadScrollControls'
import { useCaretOnOpening, useConversationKeys } from '../../routes/conversation/use-conversation-keys'
import { useThreadModel } from '../../routes/conversation/use-thread-model'
import { useThreadPlacement } from '../../routes/conversation/use-thread-placement'
import { useThreadPositioning } from '../../routes/conversation/use-thread-positioning'
import { useThreadWindow } from '../../routes/conversation/use-thread-window'
import { useTurnNavigation } from '../../routes/conversation/use-turn-navigation'
import { ChatThread } from '../chat/ChatThread'
import { QueuedMessages } from '../chat/QueuedMessages'
import { UnconfirmedThread } from '../chat/RequestCard'
import { THREAD_COLUMN, ThreadHistory } from '../chat/ThreadHistory'
import { ThreadSearch } from '../chat/ThreadSearch'
import { SignalRow } from '../chat/Signals'
import { TurnActivity } from '../chat/TurnActivity'
import { ThreadLoading } from '../ThreadLoading'
import { Banner, Button, Menu, MenuItem, MenuSeparator, cx, type BarKey, type PageBarProps } from '../ui'
import { remoteAgentLabel } from './RemoteAgent'
import { RemoteEditor } from './RemoteComposer'

type Live = ReturnType<typeof useMachineTimeline>
export interface ReadingActions {
  phone?: ReactNode
  desktop?: Pick<PageBarProps, 'keys' | 'more' | 'moreState' | 'moreTone'>
}

export function RemoteConversation({ inForeground, onPlaced, live, data, page, location, project, device, header, list }: {
  inForeground: boolean; onPlaced?: () => void; live: Live; data: Timeline; page: MachinePage; location: RemoteLocation; project: string; device: string
  header: (actions: ReadingActions) => ReactNode; list: MachineActivity
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const concentration = useConcentration()
  const editor = useRemoteComposer(location)
  const { control, read, history } = live
  const host = useMachineHost(live, editor.prefill, page.turn)
  const journal = useMemo(() => stateOf(page), [page])
  const session = data.session
  const writable = data.writable && list.writable
  const connected = !read.error && !read.isPaused
  const delivery = useMachineDelivery(location, editor, journal, writable, connected, list.receipts === 1)
  const { state } = delivery
  const canWrite = writable && connected
  const running = session.status === 'running' || session.status === 'awaiting_input'
  const canSteer = canWrite && running && page.canSteer
  // Only for UI state such as answers in progress. Never a local session identifier.
  const conversationId = location.space + '/c/' + session.id
  const fallback = writable && page.modelFallback
  const modelStandIn = useModelStandIn(conversationId, fallback || null, async () => {
    if (connected && fallback) await control({ kind: 'leaveFallback', turn: page.turn, from: fallback.from, to: fallback.to })
  })
  const { linked } = useNavModel()
  const unreadAt = linked.find(row => row.id === conversationId)?.marks?.unreadAt ?? 0
  const mark = useMachineMark({ quiet: true })
  const frame = useRef<HTMLDivElement>(null)
  useCaretOnOpening(conversationId, frame, !phone && writable)
  const scroller = useRef<HTMLDivElement>(null)
  const placement = useThreadPlacement(conversationId)
  const { thread, placed, slowReplay } = placement
  useTrackRead(placed && canWrite && unreadAt > 0 && unreadAt <= page.cursor ? conversationId : undefined, unreadAt, async read => {
    await mark.mutateAsync({ location, change: { read } })
  })
  useEffect(() => { if (placed) onPlaced?.() }, [placed, onPlaced])
  const { rows, turns, now } = useThreadModel({ state, warm: null })
  const stream = {
    state, hasMore: page.before !== null, loading: false, loadingOlder: history.isPending,
    error: history.error?.message ?? read.error?.message ?? (connected ? null : t('error.machine_offline')),
    loadOlder: async () => { if (connected && page.before !== null) history.mutate(page.before) },
  }
  const dialogs = useReadingDialogs()
  const { findOpen, turnsOpen, setTurnsOpen } = dialogs
  const { view, loadEarlier, reveal, growWindowTo } = useThreadWindow({ conversationId, thread, rows, stream, findOpen, turnsOpen })
  const { closeSearch, toggleSearch } = useThreadSearch({ page: frame, scroller, thread, growWindowTo, dialogs })
  const reading = useReadingTools(dialogs)
  const features = useFeatures()
  const [fork, setFork] = useState<MessageItem | null>(null)
  const [handoff, setHandoff] = useState(false)
  const canContinue = writable && page.continuations === 1
  const canHandOff = canContinue && features('handoff') && list.agents.some(agent => agent !== session.agent)
  if (canHandOff) reading.set('handoff', handoffTool(t, () => setHandoff(true), !connected))
  const canAskAside = writable && features('sideQuestion') && page.shortcuts?.sideQuestion
  if (canAskAside) reading.set('side-question', asideTool(t, dialogs))
  const closeAside = () => {
    if (frame.current?.querySelector('[data-side-question]')?.contains(document.activeElement)) focusComposer(frame.current)
    dialogs.setSideQuestionOpen(false)
  }
  const compaction = useMutation({
    mutationFn: async (draftId?: string) => {
      if (!data.revision) throw new Error(t('machines.changedTurn'))
      await control({ kind: 'compact', turn: page.turn, revision: data.revision, cursor: page.cursor })
      if (draftId) editor.acknowledge(draftId)
    },
    retry: false,
  })
  const canCompact = writable && features('compact') && page.shortcuts?.compact && !!data.revision
  const idle = canWrite && session.status === 'idle' && !data.pending && !state.queued.length
  const compactBusy = compaction.isPending || page.compacting
  const compact = canCompact && idle && !compactBusy ? (draftId?: string) => compaction.mutate(draftId) : undefined
  if (canCompact) reading.set('compact', compactTool(t, compactBusy, idle, () => compact?.()))
  const actions = useContext(RemoteActionsContext)
  if (actions) reading.set('actions', actionTool(t, actions, () => actions.open()))
  const pinned = usePinnedConversationTools(reading, findOpen, toggleSearch)
  const keys = pinned.shown.map((entry): BarKey => {
    const key = pinned.keyOf(entry)
    if (!actions || entry.key !== 'actions') return key
    return {
      ...key, label: t('actions.launcher.label'), count: actions.running || undefined,
      state: entry.indicatorLabel, tone: actions.proposed ? 'caution' : actions.running ? 'positive' : undefined,
      wrap: trigger => <Menu trigger={trigger} align="end">
        {actions.rows.map(row => <ActionChoice key={row.id} action={row} disabled={actions.pending}
          onSelect={() => actionView(row).primary === 'run' ? actions.run(row) : actions.open(row.id)}
          onStop={() => actions.run(row, 'stop')} />)}
        {actions.rows.length > 0 && <MenuSeparator />}
        <MenuItem icon={<SquareTerminal size={16} />} onSelect={() => actions.open()}>{t('machines.actions.all')}</MenuItem>
      </Menu>,
    }
  })
  const { turnAnchors, flashed, setFlashed, jumpToTurn, currentTurn, step: move } = useTurnNavigation({
    thread, turns, view, reveal, loadEarlier, hasMore: stream.hasMore && !stream.error,
  })
  const showSentMessage = useThreadPositioning({
    scroller, conversationId, conversation: session, placement, stream, growWindowTo, setFlashed, fromEnd: false,
  })

  const [stopError, setStopError] = useState<string | null>(null)
  const [stopping, setStopping] = useState<number | null>(null)
  const canStop = canWrite && running && stopping !== page.turn
  const stop = async () => {
    if (!canStop) return
    setStopping(page.turn)
    setStopError(null)
    try { await control({ kind: 'stop', turn: page.turn }) }
    catch (error) {
      setStopError((error as Error).message)
      // The phone's Stop button tracks a pending press until rejection or a new turn.
      if (phone) throw error
    }
    finally { setStopping(null) }
  }
  const { again, goToRequest } = useConversationKeys({ enabled: !phone, scroller, thread, canStop: canStop && !inForeground, onStop: stop })
  const { step, activity } = useTurnStep(state, { starting: session.status === 'running' && !state.turnRunning, word: useRunningToolLabel() })
  const waiting = session.status === 'awaiting_input'
  const visibleStep = !connected || waiting || (phone && concentration) ? null : activity
  const onHost = page.hostOnly || (!writable && waiting)
  const agents = useContext(LinkedAgents)
  const signals = buildSignals({ status: session.status, connected, subAgents: agents?.running ?? [], background: [], loops: [],
    queued: state.queued, pending: null, now })

  return <ThreadHost.Provider value={host}>
    <ThreadDelivery.Provider value={delivery.controls}>
    <div ref={frame} data-remote-thread={location.root} data-conversation-page={conversationId} data-finding={findOpen ? '' : undefined} data-screen={phone ? '' : undefined}
      className={cx('@container/thread keyboard-glide relative flex h-full min-w-0 flex-1 flex-col', phone ? 'screen' : 'pb-safe')}>
      {phone ? header({ phone: <Menu trigger={
        <button type="button" className="screen-bar-button" aria-label={t('toolbar.more')}><MoreHorizontal aria-hidden /></button>
      }>
        {[...reading.values()].map(item => <MenuItem key={item.key} icon={item.icon} disabled={item.disabled} opensField onSelect={item.run}>{item.label}</MenuItem>)}
      </Menu> }) : <>
        {header({ desktop: { keys, more: pinned.more, moreState: pinned.signals.join(', ') || undefined,
          moreTone: pinned.signals.length ? actions?.proposed ? 'caution' : 'positive' : undefined } })}
        {pinned.settings}
      </>}
      {canContinue && fork && data.revision && <RemoteFork item={fork} revision={data.revision}
        location={location} device={device} close={() => setFork(null)} />}
      {canHandOff && handoff && <RemoteHandoff source={session.agent} cursor={page.cursor} location={location}
        list={list} device={device} close={() => setHandoff(false)} />}
      <ThreadSearch scroller={scroller} thread={thread} open={findOpen} onClose={closeSearch}
        phoneContext={<span className="flex min-w-0 max-w-[44%] items-center gap-1 text-xs text-ink-soft">
          <Monitor aria-hidden size={12} className="shrink-0" /><bdi className="truncate">{device}</bdi>
        </span>}
        revision={state.lastSeq + state.items.length} loading={(stream.hasMore && !stream.error) || stream.loadingOlder} />
      {turnsOpen && <TurnsPicker turns={turns} currentTurn={currentTurn} onPick={jumpToTurn} onClose={() => setTurnsOpen(false)} />}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {!placed && slowReplay && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <ThreadLoading label={t('conversation.loading')} />
        </div>}
        <div ref={scroller} data-thread-scroller data-lowers-keyboard className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <ThreadScrollContext.Provider value={thread}>
            <div className={cx(THREAD_COLUMN, !placed && 'opacity-0')} data-on-hold={session.status === 'awaiting_input' || undefined}>
              {history.error && <Banner tone="caution">{history.error.message}</Banner>}
              <ThreadHistory view={view} stream={stream} showEarlier={loadEarlier} />
              {!rows.length && !running && !page.before && (data.continuation && canContinue
                ? <RemoteContinuation {...{ location, device, list }} origin={data.continuation}
                    start={idle && !delivery.busy && data.revision ? () => delivery.post({
                      action: 'send', projectId: location.projectId, id: session.id, revision: data.revision,
                      clientMessageId: uuidv4(), text: t('conversation.continuation.prompt'),
                    }, false, 'prompt') : undefined} />
                : <p className="text-sm text-ink-soft">{t('machines.noMessages')}</p>)}
              <UnconfirmedThread.Provider value={writable && !connected}>
                <ChatThread conversationId={conversationId} rows={view.rows} onFork={canContinue && connected && data.revision ? setFork : undefined} revealTools={findOpen} canDecide={canWrite} anchors={turnAnchors}
                  flashedId={flashed} turnRunning={state.turnRunning} turnStartedAt={state.turnStartedAt} activityShown={!!visibleStep} />
              </UnconfirmedThread.Provider>
              {onHost && <div data-host-request="" tabIndex={-1}>
                <Banner tone="caution">{page.hostOnly ? t('machines.hostRequest', { name: device }) : t('machines.answerThere')}</Banner>
              </div>}
              {!phone || visibleStep ? <TurnActivity label={visibleStep} announce={phone || !writable} /> : null}
              {!writable && data.pending && <p role="status" className="text-sm text-ink-soft">{t('machines.queued', { name: device })}</p>}
              <QueuedMessages conversationId={conversationId} messages={state.queued} canCancel={canWrite} canSteer={canSteer} running={running} />
            </div>
          </ThreadScrollContext.Provider>
        </div>
        {placed && !concentration && <ThreadMinimap thread={thread} turns={turns} turnAnchors={turnAnchors}
          agentLabel={remoteAgentLabel(session.agent, list.customAgents)} onJump={jumpToTurn} />}
      </div>
      <TurnNowContext.Provider value={{ step, again, signals, goToRequest }}>
        <ThreadDock scroller={scroller}>
          <div className="relative shrink-0 phone:in-data-finding:hidden">
            <ThreadScrollControls thread={thread} lastSeq={page.cursor} turnCount={turns.length} earlier={view.hidden > 0 || stream.hasMore}
              onStep={move} searching={findOpen} concentration={concentration} />
            {canAskAside && dialogs.sideQuestionOpen && (
              <div className={phone ? 'mx-auto sg-conversation-width px-1.5' : 'aside-place'}>
                <SideQuestionPanel key={conversationId} conversationId={conversationId} onClose={closeAside} />
              </div>
            )}
          </div>
          {!connected && <div className="composer-dock flex items-center justify-between gap-2 text-sm text-caution" role="status">
            {t('machines.recovering', { name: device })}
            <Button size="sm" variant="ghost" onClick={() => void read.refetch()}>{t('machines.retry')}</Button>
          </div>}
          {compaction.error && <div className="composer-dock"><Banner tone="caution">{compaction.error.message}</Banner></div>}
          {stopError && <div className="composer-dock"><Banner tone="caution">{stopError}</Banner></div>}
          {!phone && !!agents?.running.length && <div className="composer-dock pb-1.5">
            <SignalRow signals={signals.filter(s => s.kind === 'subagents')} onSelect={() => agents.open()} />
          </div>}
          {writable && <RemoteEditor {...{ location, project, device, list, editor }} thread={data} threadReadAt={read.dataUpdatedAt}
            live={{ state, connected, modelStandIn, compact, compactBusy,
              shortcuts: page.shortcuts && { ...page.shortcuts, compact: !!canCompact }, delivery, signals, turn: page.turn, canStop: phone ? canWrite && running : canStop, canSteer, stop, goToRequest }}
            activity={activity} onSubmitted={showSentMessage} />}
        </ThreadDock>
      </TurnNowContext.Provider>
    </div>
    </ThreadDelivery.Provider>
  </ThreadHost.Provider>
}

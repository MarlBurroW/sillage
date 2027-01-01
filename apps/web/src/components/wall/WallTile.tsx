import { conversationPath, worktreeDisplayState, type ConversationDto, type DecisionDto, type ProjectDto, type SessionFacts } from '@sillage/protocol'
import { EyeOff, FlaskConical, MessageCircleQuestion, MessageSquare, Pin, PinOff, X } from 'lucide-react'
import { memo, useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { useMachineGlance } from '../../lib/machine-follow'
import type { RemoteSession } from '../../lib/machine-activity'
import { emptyChatState } from '../../lib/chat-fold'
import { ThreadHost } from '../../lib/thread-host'
import { stateOf, useMachineHost } from '../../lib/machine-thread-host'
import { RemoteAgentIcon, remoteAgentLabel } from '../machines/RemoteAgent'
import { RemoteProjectMark } from '../machines/RemoteProjectMark'
import { opensHere } from '../../lib/activity'
import { agentLabel } from '../../lib/agent-identities'
import { CardRefContext } from '../../lib/card-refs'
import { isAwaitingUser, type TurnCheckpoint } from '../../lib/chat-fold'
import { runLabel, type WaitingRun } from '../../lib/benchmarks'
import { compactRelativeDate } from '../../lib/dates'
import { openDecision } from '../../lib/decisions'
import { FileLinkContext } from '../../lib/file-links'
import { GlanceContext } from '../../lib/glance'
import { useTranslate } from '../../lib/i18n'
import { useReviewAction } from '../../lib/review-guides'
import { buildSidebarSignals, presentSignal } from '../../lib/signals'
import { windowRows } from '../../lib/thread-window'
import { buildRows } from '../../lib/tool-rows'
import { useRunningToolLabel } from '../../lib/tool-style'
import { useThinkingShown } from '../../lib/thinking-display'
import { useTurnStep } from '../../lib/turn-now'
import { useChatStream } from '../../lib/use-chat-stream'
import { usePhoneLayout } from '../../lib/viewport'
import { useConversationWorktree } from '../../lib/worktrees'
import { WorkflowTasksContext, workflowTasksByToolCall } from '../../lib/workflows'
import { AgentIcon } from '../AgentIcon'
import { ChatThread } from '../chat/ChatThread'
import { SignalChip } from '../chat/Signals'
import { TurnActivity } from '../chat/TurnActivity'
import { ProjectMark } from '../ProjectMark'
import { cx, IconButton } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { WORKTREE_STATE_TEXT, WorktreeStateIcon } from '../WorktreeTag'
import { TileDecision } from './TileDecision'
import { giveWay, markFit } from './tile-fit'
import { LinkedWallTileInfo, WallTileInfo } from './WallTileInfo'

/** Rows kept from the end: enough to fill a tall tile, few enough to stay light. */
const TAIL_ROWS = 30

/** Those a conversation needs to fill its window: a shorter turn is seen under the ones before it. */
const WINDOW_ROWS = 14


const noop = () => {}

/**
 * Marks the card under the pointer. `:hover` on it would do, but has the browser restyle all that the
 * card holds each time, on account of Tailwind's `group-hover` (`:hover *`): as it opens, above all.
 */
const pointed = ({ type, currentTarget }: PointerEvent<HTMLElement>) => { currentTarget.toggleAttribute('data-pointed', type === 'pointerenter') }

const ANSWERED_THERE = { canWrite: true }
const READ_ONLY = { canWrite: false }

/**
 * What rows read around them to draw the paths, pictures and references they cite. The same as in the
 * conversation, so that a card has them alike, less what is too heavy for a wall of them.
 */
function ThreadScope({ conversation, workflowTasks, children }: {
  conversation: ConversationDto | RemoteSession
  workflowTasks: ReturnType<typeof workflowTasksByToolCall>
  children: ReactNode
}) {
  if ('remote' in conversation) return <GlanceContext.Provider value={READ_ONLY}>{children}</GlanceContext.Provider>
  return (
    <FileLinkContext.Provider value={conversation.id}>
      <CardRefContext.Provider value={conversation.projectId}>
        <WorkflowTasksContext.Provider value={workflowTasks}>
          <GlanceContext.Provider value={conversation.isOwner ? ANSWERED_THERE : READ_ONLY}>{children}</GlanceContext.Provider>
        </WorkflowTasksContext.Provider>
      </CardRefContext.Provider>
    </FileLinkContext.Provider>
  )
}

/** Side of a card's mark, in the box where the conversation has its agent's logo. */
const MARK_SIZE = 28
const PERSONAL_MARK = { '--mark-size': `${MARK_SIZE}px`, '--mark': 'var(--sg-ink-faint)' } as CSSProperties

/** The project as the rail shows it; a discussion held outside any project wears the rail's icon for them. */
function PlaceMark({ project }: { project: ProjectDto | null }) {
  if (project) return <ProjectMark project={project} size={MARK_SIZE} className="wall-tile-mark" />
  return <span aria-hidden style={PERSONAL_MARK} className="nav-project-mark wall-tile-mark"><MessageSquare size={15} className="roomy:size-4" /></span>
}

interface WallTileProps {
  conversation: ConversationDto | RemoteSession
  facts: SessionFacts
  project: ProjectDto | null
  decision: DecisionDto | null
  /** The benchmark run that waits in this conversation: it is then told by its benchmark and its configuration. */
  run: WaitingRun | null
  index: number
  /** Grid columns it takes. */
  span: number
  /** Shown in the foreground: its place stays empty on the wall meanwhile. */
  opened: boolean
  covered: boolean
  away: boolean
  pinned: boolean
  onOpen: (id: string) => void
  /** Absent where there is no saved view to pin to. */
  onPin?: (id: string) => void
  onDismiss: (id: string) => void
}

/**
 * One session on the wall, as a small conversation: its header, the last thing it was asked and the
 * end of its answer, drawn by the conversation's own components. It only shows; a click opens the
 * session in the foreground, where everything can be answered.
 */
export const WallTile = memo(function WallTile(props: WallTileProps) {
  const row = props.conversation
  return 'remote' in row ? <LinkedTile {...props} row={row} /> : <LocalTile {...props} row={row} />
})

function LocalTile({ row, ...props }: WallTileProps & { row: ConversationDto }) {
  const stream = useChatStream(row.id, row.status, row.lastNotableSeq)
  return <Tile {...props} stream={stream} />
}

function LinkedTile({ row, ...props }: WallTileProps & { row: RemoteSession }) {
  const { element, live } = useMachineGlance(row, !props.opened, props.covered || props.away ? null : '.wall-tile-head')
  const { data, error, isPending } = live.read
  const page = live.denied ? null : data?.page
  const state = useMemo(() => page ? stateOf(page) : emptyChatState(), [page])
  const host = useMachineHost(live, noop, page?.turn ?? 0)
  const t = useTranslate()
  return <ThreadHost.Provider value={host}>
    <Tile {...props} element={element} stream={{ state, status: row.status, warm: null, hasMore: !!page?.before,
      loading: isPending, error: error?.message ?? (data?.unavailable ? t('machines.historyUnavailable') : null) }} />
  </ThreadHost.Provider>
}

type TileStream = Pick<ReturnType<typeof useChatStream>, 'state' | 'warm' | 'hasMore' | 'loading' | 'status' | 'error'>
function Tile({ element, conversation, facts, project, decision, run, index, span, opened, away, pinned, onOpen, onPin, onDismiss, stream }: WallTileProps & { element?: RefObject<HTMLElement | null>; stream: TileStream }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const remote = 'remote' in conversation ? conversation : null
  const local = 'remote' in conversation ? null : conversation
  const tree = useConversationWorktree(local)
  const agentName = remote ? remoteAgentLabel(remote.agent, remote.names) : agentLabel(conversation.agent)
  const logo = (size: number) => remote ? <RemoteAgentIcon agent={remote.agent} names={remote.names} size={size} /> : <AgentIcon agent={conversation.agent} size={size} />

  const { items, turnRunning, checkpoints, tasks } = stream.state
  const thinkingShown = useThinkingShown()
  const welcome = local?.welcome ?? false
  // The card is the turn under way: what was asked stays in view, above the end of the answer.
  const { at, ask, request, asks, rows, cut } = useMemo(() => {
    const at = items.findLastIndex((item) => item.kind === 'message' && item.role === 'user' && !item.parentToolCallId)
    const since = items.slice(at + 1)
    const waiting = since.findLast(isAwaitingUser)
    const rows = buildRows(waiting ? since.filter((item) => item !== waiting) : since, null, turnRunning, thinkingShown, welcome)
    return {
      at,
      ask: at < 0 ? null : buildRows([items[at]!], null, turnRunning, thinkingShown),
      request: waiting ? buildRows([waiting], null, turnRunning, thinkingShown) : null,
      asks: waiting?.id,
      rows: rows.slice(-TAIL_ROWS),
      cut: rows.length > TAIL_ROWS,
    }
  }, [items, turnRunning, thinkingShown, welcome])
  const turn = at < 0 ? null : checkpoints.find((checkpoint) => checkpoint.openerId === items[at]!.id) ?? null
  const workflowTasks = useMemo(() => workflowTasksByToolCall(tasks, stream.warm === false), [tasks, stream.warm])
  // What its window shows besides, for the picture that goes between the two (card-picture.ts).
  const { earlier, whole } = useMemo(() => {
    if (!opened) return { earlier: null, whole: false }
    const before = windowRows(buildRows(items.slice(0, Math.max(0, at)), null, false, thinkingShown, welcome), Math.max(0, WINDOW_ROWS - rows.length))
    return { earlier: before.rows, whole: !stream.hasMore && !cut && before.hidden === 0 }
  }, [opened, items, at, rows, cut, thinkingShown, welcome, stream.hasMore])
  const review = useReviewAction(opened ? local : null)
  // Answers and actions, on rows drawn alike in the card, in the picture that leaves it and in the
  // conversation. Where a turn is over, the line under its answer takes room: each thread is told so.
  const thread = {
    conversationId: conversation.id,
    checkpoints,
    canDecide: !!local?.isOwner || !!remote?.marks,
    agentSessionId: stream.state.agentSessionId,
    onFork: opened && local?.isOwner ? noop : undefined,
    onRestoreCheckpoint: opened && local?.isOwner && !turnRunning ? noop : undefined,
    reviewOf: (checkpoint: TurnCheckpoint) => review({ scope: 'turn', turnKey: checkpoint.key }),
  }
  const body = useRef<HTMLDivElement>(null)
  const asked = ask !== null
  const waits = asks !== undefined || decision !== null
  useLayoutEffect(() => phone || !waits ? undefined : giveWay(body.current), [phone, waits, asks, asked])
  const state = facts.state
  const { activity: doing } = useTurnStep(stream.state, {
    starting: stream.status === 'running' && !turnRunning, plain: welcome, word: useRunningToolLabel(),
  })
  const activity = state === 'running' ? doing ?? t('wall.tile.working') : null
  // The words and colours the session's own list and header use for what it waits on or stopped on.
  const told = state === 'running' ? null
    : presentSignal(buildSidebarSignals({ status: state === 'attention' ? 'awaiting_input' : state === 'error' ? 'error' : 'idle', background: 0, loops: 0 }))
  const signal = told?.kind === 'awaiting' && !phone ? { ...told, label: t('signal.awaiting.you') } : told
  const since = compactRelativeDate(local?.metrics.statusChangedAt ?? remote?.statusChangedAt ?? facts.activityAt)

  const shown = tree ? worktreeDisplayState(tree) : remote?.tree?.state
  const worktreeLabel = shown ? t(`worktrees.state.${shown}`) : null
  const open = (event: MouseEvent) => {
    // Opened elsewhere, the link leads to the conversation itself.
    if (!opensHere(event)) return
    event.preventDefault()
    onOpen(conversation.id)
  }
  return (
    <article
      ref={element}
      className={cx('wall-tile', opened && 'wall-tile-opened', away && 'wall-tile-away', facts.unread && 'wall-tile-unread')}
      data-conversation-id={conversation.id}
      data-state={state}
      style={{ gridColumn: `span ${span}` }}
      onPointerEnter={pointed}
      onPointerLeave={pointed}
    >
      <header className="wall-tile-head">
        {/*
         * Where the conversation has its agent's logo, the card shows whose project it is. That logo is
         * there too, unseen, for the way into the conversation to turn one into the other (card-picture.ts).
         */}
        <span className="wall-tile-logo" aria-hidden>
          {run ? <span className="wall-tile-mark wall-tile-lab"><FlaskConical size={16} /></span> : remote?.project ? <span className="wall-tile-mark"><RemoteProjectMark project={remote.project} size={MARK_SIZE} /></span> : <PlaceMark project={project} />}
          <span className="wall-tile-logo-window">{logo(20)}</span>
        </span>
        <div className="wall-tile-heading">
          <div className="wall-tile-place">
            {remote ? <span className="max-w-[52%] truncate font-medium text-ink" data-remote-host="">{remote.device}</span> : null}
            {remote ? <span aria-hidden>·</span> : null}
            <span className="wall-tile-project">{remote ? remote.project?.name ?? t('machines.personal') : run ? `${t('benchmark.title')} · ${run.benchmark.name}` : project?.name ?? t('discussions.title')}</span>
            {remote && shown && worktreeLabel ? <Tooltip label={[worktreeLabel, remote.tree?.branch].filter(Boolean).join(' · ')}>
              <span className={cx('wall-tile-tree', WORKTREE_STATE_TEXT[shown])}><WorktreeStateIcon state={shown} size={12} /><span className="truncate">{remote.tree?.branch}</span></span>
            </Tooltip> : null}
            {tree && shown && worktreeLabel ? (
              <Tooltip label={`${tree.name} · ${worktreeLabel}`}>
                <span className={cx('wall-tile-tree', WORKTREE_STATE_TEXT[shown])}><WorktreeStateIcon state={shown} size={12} /><span className="truncate">{tree.branch ?? tree.name}</span></span>
              </Tooltip>
            ) : null}
            {away ? (
              <Tooltip label={t('wall.tile.awayHint')}>
                <span className="wall-tile-away-tag"><EyeOff size={11} className="roomy:size-3" />{t('wall.tile.away')}</span>
              </Tooltip>
            ) : null}
          </div>
          <div className="wall-tile-name">
            {/* The agent stays in sight, as on each row of the session list. */}
            <Tooltip label={agentName}>
              <span className="wall-tile-cli" role="img" aria-label={agentName}>{logo(14)}</span>
            </Tooltip>
            {/* Stretched over the whole card, so any click on it opens the session. */}
            <Link to={'remote' in conversation ? conversation.path : conversationPath(conversation)} onClick={open} className="wall-tile-title"
              aria-label={remote ? t('machines.projectOn', { name: conversation.title, machine: remote.device }) : undefined}>
              {run ? runLabel(run) : conversation.title}
            </Link>
            {facts.unread ? <span className="wall-tile-unread-dot" role="img" aria-label={t('wall.tile.unread')} /> : null}
            {pinned ? <Tooltip label={t('wall.tile.pinned')}><span className="wall-tile-pinned"><Pin size={12} /></span></Tooltip> : null}
          </div>
        </div>
        <span className="wall-tile-actions">
          {index < 9 ? <kbd className="wall-tile-key" title={t('wall.tile.shortcut', { key: index + 1 })}>{index + 1}</kbd> : null}
          {onPin ? <IconButton size="sm" label={pinned ? t('wall.tile.unpin') : t('wall.tile.pin')} aria-pressed={pinned} onClick={() => onPin(conversation.id)}>
            {pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </IconButton> : null}
          <IconButton size="sm" label={t('wall.tile.dismiss')} onClick={() => onDismiss(conversation.id)}><X size={14} /></IconButton>
        </span>
      </header>

      <ThreadScope conversation={conversation} workflowTasks={workflowTasks}>
        {/* A picture of the thread: nothing in it takes the pointer, the keyboard or a reader's turn. */}
        <div ref={body} className="wall-tile-body" data-whole={whole || undefined} data-on-hold={(!phone && state === 'attention') || undefined} inert aria-hidden>
          {/* Always there: coming in as the card opens, it would have all that follows it restyled. */}
          <div className="wall-tile-earlier">{earlier ? <ChatThread {...thread} rows={earlier} turnRunning={phone ? undefined : false} onShowChanges={noop} /> : null}</div>
          {ask ? <div className="wall-tile-ask"><ChatThread {...thread} rows={ask} /></div> : null}
          <div ref={markFit} className="wall-tile-thread">
            <div className="wall-tile-thread-body">
              {stream.loading && items.length === 0 ? <p className="wall-tile-note">{t('wall.tile.loading')}</p> : null}
              {stream.error ? <p className="wall-tile-note sg-notice sg-notice-critical sg-notice-message">{stream.error}</p> : null}
              <ChatThread {...thread} rows={rows} turn={turn} turnRunning={phone && !turnRunning ? undefined : turnRunning}
                turnStartedAt={stream.state.turnStartedAt} activityShown={!!activity} onShowChanges={opened ? noop : undefined} />
            </div>
          </div>
          {request ? <div className="wall-tile-request"><ChatThread {...thread} rows={request} /></div> : null}
        </div>
      </ThreadScope>

      {decision && !phone ? <TileDecision decision={decision} /> : decision ? (
        <button type="button" className="wall-tile-decision" onClick={() => openDecision(decision.id)}>
          <MessageCircleQuestion size={14} /><span className="truncate">{decision.question}</span><span className="wall-tile-decision-cta">{t('wall.tile.decide')}</span>
        </button>
      ) : null}

      {/* Marked when its conversation does not say it in the same words around the thread: it then stays with the card. */}
      <footer className="wall-tile-foot" data-own={!((activity && doing) || (phone && signal)) || undefined}>
        {activity ? <TurnActivity label={activity} /> : signal ? <SignalChip signal={signal} /> : <span className="wall-tile-done">{t('sessionRows.idle')}</span>}
        <span className="wall-tile-since">{t(state === 'running' || state === 'attention' ? 'sessionRows.since' : 'sessionRows.ago', { time: since })}</span>
      </footer>
      {'remote' in conversation
        ? <LinkedWallTileInfo conversation={conversation} kept={!phone} />
        : <WallTileInfo conversation={conversation} tree={tree} kept={!phone} />}
    </article>
  )
}

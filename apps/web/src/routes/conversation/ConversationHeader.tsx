import { memo } from 'react'
import { Skeleton } from '../../components/ui/Loading'
import { Link } from 'react-router-dom'
import { ArrowLeft, CalendarClock, FlaskConical, Maximize2, SquareKanban, X } from 'lucide-react'
import { benchmarkPath, conversationPath, schedulePath, type ConversationDto, type ProjectDto, type WorktreeDto } from '@sillage/protocol'
import { AgentIcon } from '../../components/AgentIcon'
import { columnLabel } from '../../components/board/columns'
import { SignalRow } from '../../components/chat/Signals'
import { WorkspaceLabel } from '../../components/chat/WorkspaceLabel'
import { NavColumnUnfoldButton } from '../../components/NavColumnUnfoldButton'
import { PanelToggle } from '../../components/panel/PanelToggle'
import { Tooltip, TooltipProvider } from '../../components/ui/Tooltip'
import { IconButton, cx } from '../../components/ui'
import { agentLabel } from '../../lib/agent-identities'
import { useTranslate } from '../../lib/i18n'
import type { Signal, SignalKind } from '../../lib/signals'
import { ConversationToolbar } from './ConversationToolbar'
import type { ConversationDialogState } from './use-conversation-dialogs'

/** Header-retained states indicating that displayed content is no longer current. */
const HEADER_SIGNALS = new Set<SignalKind>(['error', 'interrupted', 'offline'])

/**
 * The conversation's title row: agent, project, branch and card, then the toolbar and panel toggle.
 * Memoized, as the composer is: the page renders at each beat of a streamed reply.
 */
export const ConversationHeader = memo(function ConversationHeader({
  conversationId,
  conversation,
  project,
  worktree,
  worktreesLoaded,
  projectPending,
  signals,
  concentration,
  isOwner,
  canCompact,
  compactBusy,
  canMove,
  canAskAside,
  idle,
  cardShown,
  showCard,
  compact,
  panelReplaced,
  dialogs,
  onClose,
}: {
  conversationId: string
  conversation: ConversationDto
  project: ProjectDto | undefined
  worktree: WorktreeDto | undefined
  worktreesLoaded: boolean
  projectPending: boolean
  signals: Signal[]
  concentration: boolean
  isOwner: boolean
  canCompact: boolean
  compactBusy: boolean
  canMove: boolean
  /** The CLI answers side questions and the viewer owns the session, whose quota they spend. */
  canAskAside: boolean
  /** No turn is open: compaction is offered only then. */
  idle: boolean
  cardShown: boolean
  showCard: () => void
  compact: () => Promise<void>
  /** The docked panel already shows its own toggle in this spot. */
  panelReplaced: boolean
  dialogs: ConversationDialogState
  /** Present when the conversation is a window over another page: it can be closed, or opened as a page. */
  onClose?: () => void
}) {
  const t = useTranslate()

  return (
    <header
      data-window-top
      className={cx(
        'surface sticky top-0 z-10 flex shrink-0 flex-wrap items-center gap-1.5',
        // `py-1` around 44px controls gives the panel header's height: the two rules meet
        // when the panel is docked, and the two panel toggles share one spot.
        'border-b border-line px-2 py-1 @min-[44rem]/thread:gap-3 @min-[44rem]/thread:px-4',
        // Held sideways, a phone's keyboard leaves room for the thread and the field alone. While one
        // searches the thread on a phone, the search takes this place.
        'phone:in-data-finding:hidden keyboard-glide sideways:max-h-14 sideways:overflow-hidden sideways:kb:invisible sideways:kb:max-h-0 sideways:kb:border-0 sideways:kb:py-0',
        // The show-navigation button occupies this corner: without reserved space,
        // it covers the CLI icon.
        concentration && 'sg-concentration-header',
      )}
    >
      {/* On a phone the window fills the screen, and the way back takes the menu's corner. */}
      {onClose ? <IconButton label={t('wall.session.back')} onClick={onClose} className="md:hidden"><ArrowLeft size={20} /></IconButton>
        : !concentration ? <NavColumnUnfoldButton /> : null}
      <span
        role="img"
        aria-label={agentLabel(conversation.agent)}
        title={agentLabel(conversation.agent)}
        className="flex size-8 shrink-0 items-center justify-center"
      >
        <AgentIcon agent={conversation.agent} size={20} />
      </span>

      <div className="sg-conversation-heading min-w-0 flex-1">
        {/* Preserve project width; truncate the branch first. */}
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
          {conversation.projectId ? <>
          <Link
            to={`/p/${conversation.projectId}`}
            className="max-w-[60%] shrink-0 truncate rounded-sm hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            {projectPending ? <span role="status" aria-label={t('project.loading')}><Skeleton className="h-3 w-24" /></span> : project?.name ?? t('shell.project.settings')}
          </Link>
          {/* A worktree has a bar of its own below, and takes this place while that bar is folded. */}
          <span className={conversation.worktreeId ? 'hidden min-w-0 cramped:flex sideways:flex' : 'contents'}>
            <WorkspaceLabel
              worktreeId={conversation.worktreeId}
              worktree={worktree}
              worktreesLoaded={worktreesLoaded}
              projectGit={project?.git}
              projectPath={project?.workspacePath}
            />
          </span>
          {/*
           * The card sits with the project and branch: it names what the session is for.
           * Opening it in the panel keeps the thread in view, unlike leaving for the board.
           */}
          {conversation.card ? (
            <button
              type="button"
              onClick={showCard}
              title={t('conversation.card.open', { number: conversation.card.number, title: conversation.card.title, column: columnLabel(conversation.card.column) })}
              className="flex min-w-0 items-center gap-1 rounded-sm text-ink-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <SquareKanban size={12} className="shrink-0" />
              <span className="shrink-0 font-medium">#{conversation.card.number}</span>
              <span className="min-w-0 truncate">{conversation.card.title}</span>
            </button>
          ) : null}
          </> : conversation.benchmarkId ? (
            // A run belongs to its benchmark: lead back to the table rather than to Discussions.
            <Link to={benchmarkPath(conversation.benchmarkId)} className="flex min-w-0 items-center gap-1 text-ink-soft hover:text-ink">
              <FlaskConical size={12} className="shrink-0" />
              <span>{t('benchmark.runOf')}</span>
            </Link>
          ) : conversation.scheduleId ? (
            // A personal automation's run, likewise: back to its task, which keeps its history.
            <Link to={schedulePath({ id: conversation.scheduleId, projectId: null })} className="flex min-w-0 items-center gap-1 text-ink-soft hover:text-ink" data-schedule-run>
              <CalendarClock size={12} className="shrink-0" />
              <span>{t('schedule.runOf')}</span>
            </Link>
          ) : <span>{t('discussions.personal')}</span>}
        </div>
        <p className="truncate text-sm font-medium" title={conversation.title}>{conversation.title}</p>


      </div>

      {/*
       * The header retains only states invalidating the current reading: errors,
       * interrupted turns or disconnected links. Everything else lives above the composer,
       * visible alongside the header; repeating it would duplicate it.
       */}
      <SignalRow signals={signals.filter((signal) => HEADER_SIGNALS.has(signal.kind))} />

      {/*
       * Narrow threads keep full touch targets on a separate action row. `order-last` sends
       * that row below the panel toggle, which stays in the heading's corner.
       */}
      <TooltipProvider delayDuration={120}>
        <ConversationToolbar
          conversation={conversation}
          conversationId={conversationId}
          isOwner={isOwner}
          canCompact={canCompact}
          compactBusy={compactBusy}
          canMove={canMove}
          canAskAside={canAskAside}
          idle={idle}
          cardShown={cardShown}
          showCard={showCard}
          compact={compact}
          dialogs={dialogs}
          windowed={Boolean(onClose)}
        />
        {/*
         * Outside the scrolling row and last: the far right corner, where the panel opens,
         * whatever the width. The panel belongs to the conversation and reads this thread's
         * working directory, including its worktree, not the project's. The negative margins
         * leave 4px to the edge, as in the panel's header.
         */}
        <PanelToggle page replaced={panelReplaced} className={onClose ? 'max-md:-mr-1' : '-mr-1 @min-[44rem]/thread:-mr-3'} />
        {onClose ? (
          <div className="flex shrink-0 items-center max-md:hidden md:-mr-1 @min-[44rem]/thread:-mr-3">
            <Tooltip label={t('wall.session.page')}>
              <Link to={conversationPath(conversation)} aria-label={t('wall.session.page')}
                className="inline-flex size-11 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-surface-high hover:text-ink">
                <Maximize2 size={17} />
              </Link>
            </Tooltip>
            <IconButton label={t('common.close')} onClick={onClose}><X size={19} /></IconButton>
          </div>
        ) : null}
      </TooltipProvider>
    </header>
  )
})

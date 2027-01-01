import { useLinkedThread } from '../../lib/thread-host'
import { useConcentration } from '../../lib/concentration'
import { compactNoticeRows, type NoticeRow } from '../../lib/notice-rows'
import { NoticeGroup } from './NoticeGroup'
import { AutoReviewDenialNotice } from './AutoReviewDenialNotice'
import { AUTO_REVIEW_DENIED_NOTICE, PERMISSION_AUTO_ACCEPTED_NOTICE } from '@sillage/protocol'
import { DiffCard } from './DiffCard'
import { ShieldOff } from 'lucide-react'
import { Fragment, Suspense, type ComponentProps, type RefObject } from 'react'
import { closingAnswers } from '../../lib/closing-answers'
import { hasThinking, hasVisibleContent, noticeText, type MessageItem, type TurnCheckpoint } from '../../lib/chat-fold'
import { MessageTurnContext, messageTurn, type MessageTurn } from '../../lib/file-excerpt'
import { isOutgoing } from '../../lib/outbox'
import { currentThinking, thinkingDisplay } from '../../lib/thinking-display'
import type { ChatRow } from '../../lib/tool-rows'
import { translate, translateError } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { MessageMenu } from '../phone/MessageMenu'
import { Banner, cx } from '../ui'
import { AgentFailure, isAgentFailure } from './AgentFailure'
import { ElicitationPrompt } from './ElicitationPrompt'
import { McpInstallPrompt } from './McpInstallPrompt'
import { SkillInstallPrompt } from './SkillInstallPrompt'
import { UserBrowserOfferCard } from './UserBrowserOfferCard'
import { BrowserSigninCard } from './BrowserSigninCard'
import { GitAccessCard } from './GitAccessCard'
import { MessageBubble } from './MessageBubble'
import { PermissionPrompt } from './PermissionPrompt'
import { PlanReview } from './PlanReview'
import { PlanProgress } from './PlanProgress'
import { QuestionPrompt } from './QuestionPrompt'
import { TaskResult } from './TaskResult'
import { ToolCall, ToolCallGroup } from './ToolCall'
import { TurnChanges } from './TurnChanges'
import { CutTurn, ThreadError } from './ThreadError'
import { ThreadNote, ThreadRule } from './StepLine'
import { UsageLimitStop, UsageResumeNudge } from './UsageResumeNudge'
import { ErrorBoundary, ItemCrash } from '../ErrorBoundary'
import { HostSignInFix } from '../ClaudeGuidedLogin'
import { HostLoginFix } from '../HostCliLogin'
import { RestartResume } from './RestartResume'
import { USAGE_LIMIT_STOP_NOTICE, hostAuthFailureAgent } from '@sillage/protocol'
import { lazyWithReload } from '../../lib/lazy-reload'

// One conversation per account has these cards: they stay out of the main bundle (precache limit).
const WelcomeCardView = lazyWithReload(() => import('../welcome/WelcomeCard').then((module) => ({ default: module.WelcomeCardView })))
// Rare as well, and it brings every feature's setup with it.
const FeatureProposalCard = lazyWithReload(() => import('./FeatureProposalCard').then((module) => ({ default: module.FeatureProposalCard })))

/**
 * Additional content beneath translated Sillage error titles. Full messages serve log readers
 * without catalogs (scheduler, webhooks) but would repeat the title; older logs contain French
 * text.
 */
const ERROR_DETAILS: Record<string, (message: string) => string> = {
  daemon_restarted: () => '',
  // The title says it all; the message waits right below in the queue, with its buttons.
  delivery_timeout: () => '',
  // Only the final parenthesized reason adds information. Translate Sillage-authored reasons;
  // preserve native CLI errors.
  config_applied_by_restart: (message) => {
    const reason = /\(([^]*)\)\.?$/.exec(message)?.[1] ?? message
    return LIVE_CHANGE_REFUSED.has(reason) ? translate('error.config_applied_by_restart.live') : reason
  },
}
/** restartForConfig reason in English matching earlier logs. */
const LIVE_CHANGE_REFUSED = new Set(['the CLI cannot apply this change live', 'le CLI ne gère pas ce changement à chaud'])

/**
 * Conversation thread shared by main agent and subagents: identical events should not require two
 * rendering implementations. Page additions (turn anchors, highlighting, forks) are optional
 * because panels offer no rail or fork button.
 */
/** Under a turn refused for the host sign-in, the way to renew it. */
function hostFix(code: string) {
  const agent = hostAuthFailureAgent(code)
  if (agent === 'claude') return <HostSignInFix />
  return agent ? <HostLoginFix agent={agent} /> : null
}

export function ChatThread({
  rows,
  conversationId,
  canDecide = false,
  agentSessionId = null,
  mayCollapseTools = true,
  revealTools = false,
  onFork,
  flashedId = null,
  anchors,
  checkpoints,
  turn = null,
  onShowChanges,
  onRestoreCheckpoint,
  reviewOf,
  turnRunning,
  turnStartedAt,
  activityShown = false,
}: {
  rows: ChatRow[]
  conversationId: string
  /**
   * Allow responding to prompts. False by default, including read-only shared conversations, where
   * prompts render without actions.
   */
  canDecide?: boolean
  /**
   * The CLI thread the session runs now (`ChatState.agentSessionId`): a denial from an earlier one
   * can no longer be allowed. Absent on subagent threads, which hold no denials.
   */
  agentSessionId?: string | null
  /** Completed sequences may fold; each waits by itself while the reader is elsewhere (`useFollowing`). */
  mayCollapseTools?: boolean
  /**
   * Thread search is open: one-line sequences show their calls and folded reasoning opens, so
   * matches inside are found.
   */
  revealTools?: boolean
  /** Absent when threads cannot fork because subagents have no independent entity. */
  onFork?: (message: MessageItem) => void
  /** Recently reached message highlighted briefly for orientation. */
  flashedId?: string | null
  /** User-message positions kept current for turn navigation. */
  anchors?: RefObject<Map<string, HTMLElement>>
  /** Turn checkpoints absent on subagent threads. */
  checkpoints?: TurnCheckpoint[]
  /** Turn the first rows belong to, when the message that opened it is drawn elsewhere. */
  turn?: TurnCheckpoint | null
  onShowChanges?: (checkpoint: TurnCheckpoint, path?: string) => void
  onRestoreCheckpoint?: (checkpoint: TurnCheckpoint, undo: boolean) => void
  /** The guided review of a turn's changes, or null where none can be offered. */
  reviewOf?: (checkpoint: TurnCheckpoint) => ComponentProps<typeof TurnChanges>['review']
  /** The answer of the last turn gets its time and its actions once this says the turn is over. */
  turnRunning?: boolean
  turnStartedAt?: number | null
  /** The main thread and its wall tile can already show a live step beneath the rows. */
  activityShown?: boolean
}) {
  const linked = useLinkedThread()
  const concentration = useConcentration()
  const phone = usePhoneLayout()
  const answers = closingAnswers(rows, turnRunning ?? true)
  const thinking = currentThinking(rows, turnRunning === true, turnStartedAt)
  const live = thinkingDisplay.use() === 'live'
  // Earlier restarts keep their notice; only one nobody wrote after can still be resumed.
  const lastWord = rows.findLast((row) => row.kind === 'item' && ((row.item.kind === 'error' && row.item.code === 'daemon_restarted') || (row.item.kind === 'message' && row.item.role === 'user' && !row.item.parentToolCallId)))
  const lastCut = lastWord?.kind === 'item' && lastWord.item.kind === 'error' ? lastWord.item.id : null

  // Place turn markers at their ends, before the next user message or after the final item.
  // Identify turns by their opening message.
  const byOpener = new Map<string, TurnCheckpoint>()
  for (const checkpoint of checkpoints ?? []) {
    if (checkpoint.openerId) byOpener.set(checkpoint.openerId, checkpoint)
  }
  let current = turn
  /**
   * Code an answer cites reads from its turn's end capture. A user message's citations predate its
   * turn, so they read the current file like a turn without capture; subagent threads say nothing.
   */
  const turnOf = (checkpoint: TurnCheckpoint | null): MessageTurn | null =>
    checkpoints === undefined ? null : messageTurn(checkpoint?.key ?? null, checkpoint?.status ?? 'failed')
  const strip = (checkpoint: TurnCheckpoint | null) =>
    checkpoint && onShowChanges ? (
      <TurnChanges
        key={`checkpoint-${checkpoint.key}`}
        checkpoint={checkpoint}
        onShow={onShowChanges}
        onRestore={onRestoreCheckpoint}
        review={reviewOf?.(checkpoint)}
      />
    ) : null

  return (
    <MessageMenu enabled={phone}>
      {compactNoticeRows(rows).map((row) => {
        if (row.kind === 'item' && row.item.kind === 'message' && row.item.role === 'user' && !row.item.parentToolCallId) {
          const closing = strip(current)
          current = byOpener.get(row.item.id) ?? null
          if (closing) {
            return (
              <Fragment key={`turn-${row.item.id}`}>
                {closing}
                {renderRow(row)}
              </Fragment>
            )
          }
        }
        return renderRow(row)
      })}
      {strip(current)}
    </MessageMenu>
  )

  /** Each element behind its own boundary: one view that cannot draw a payload (a CLI update changed its shape) must not take the thread, the composer and Stop with it. */
  function renderRow(row: ChatRow | NoticeRow) {
    return (
      <ErrorBoundary key={row.key} label="thread item" fallback={(error) => <ItemCrash error={error} />}>
        {renderRowContent(row)}
      </ErrorBoundary>
    )
  }

  function renderRowContent(row: ChatRow | NoticeRow) {
        if (row.kind === 'notice-group') return <NoticeGroup key={row.key} row={row} />
        if (row.kind === 'tool-group') {
          return <ToolCallGroup quiet={concentration} reveal={revealTools} key={row.key} tools={row.tools} complete={row.complete} mayCollapse={mayCollapseTools} conversationId={conversationId} />
        }
        if (row.kind === 'tool') {
          return <ToolCall key={row.key} tool={row.tool} conversationId={conversationId} />
        }

        const item = row.item
        switch (item.kind) {
          case 'message':
            // Until the first words, the moving activity line (and any token count) says it all.
            // Subagent threads without that line still need their own pulsing label.
            if (live && activityShown && item.thinkingPending && !hasThinking(item) && !hasVisibleContent(item, false)) return null
            // data-seq applies to both roles because search may target agent replies. Turn anchors
            // apply only to user messages delimiting navigation turns.
            return (
              <div
                key={item.id}
                data-seq={item.seq}
                data-by={item.role === 'user' ? 'user' : 'agent'}
                className={cx(flashedId === item.id && 'sg-flash-turn', phone && item.role === 'user' && 'mt-2 first:mt-0')}
                ref={
                  anchors && item.role === 'user'
                    ? (node) => {
                        if (!node) return
                        anchors.current.set(item.id, node)
                        // Use a block body: Map.delete returns boolean while React requires cleanup functions returning nothing.
                        return () => {
                          anchors.current.delete(item.id)
                        }
                      }
                    : undefined
                }
              >
                <MessageTurnContext.Provider value={turnOf(item.role === 'user' ? null : current)}>
                  <MessageBubble
                    message={item}
                    thinkingNow={thinking === item.id}
                    onFork={item.role === 'user' && !isOutgoing(item) ? onFork : undefined}
                    reveal={revealTools}
                    actions={answers.last === item.id ? 'full' : !answers.earlier.has(item.id) ? 'none' : phone ? 'more' : 'full'}
                  />
                </MessageTurnContext.Provider>
              </div>
            )
          case 'permission':
            return (
              <PermissionPrompt
                key={item.id}
                conversationId={conversationId}
                permission={item}
                canDecide={canDecide}
              />
            )
          case 'mcp_install':
            return (
              <McpInstallPrompt
                key={item.id}
                conversationId={conversationId}
                item={item}
                canDecide={canDecide}
              />
            )
          case 'user_browser_offer':
            return <UserBrowserOfferCard key={item.id} conversationId={conversationId} item={item} canDecide={canDecide} />
          case 'browser_signin':
            return <BrowserSigninCard key={item.id} conversationId={conversationId} item={item} canDecide={canDecide} />
          case 'git_access':
            return <GitAccessCard key={item.id} conversationId={conversationId} item={item} canDecide={canDecide} />
          case 'welcome_card':
            return <Suspense key={item.id} fallback={null}><WelcomeCardView conversationId={conversationId} item={item} canDecide={canDecide} /></Suspense>
          case 'feature_proposal':
            return <Suspense key={item.id} fallback={null}><FeatureProposalCard conversationId={conversationId} item={item} canDecide={canDecide} /></Suspense>
          case 'skill_install':
            return (
              <SkillInstallPrompt
                key={item.id}
                conversationId={conversationId}
                item={item}
                canDecide={canDecide}
              />
            )
          case 'question':
            return (
              <QuestionPrompt
                key={item.id}
                conversationId={conversationId}
                item={item}
                canDecide={canDecide}
              />
            )
          case 'elicitation':
            return (
              <ElicitationPrompt
                key={item.id}
                conversationId={conversationId}
                item={item}
                canDecide={canDecide}
              />
            )
          case 'plan':
            return (
              <PlanReview
                key={item.id}
                conversationId={conversationId}
                item={item}
                canDecide={canDecide}
              />
            )
          case 'error': {
            if (!linked && isAgentFailure(item.code)) {
              if (!phone) return <ThreadError key={item.id} code={item.code}><AgentFailure conversationId={conversationId} code={item.code} message={item.message} /></ThreadError>
              return (
                <Banner key={item.id} tone={item.recoverable ? 'caution' : 'critical'}>
                  <AgentFailure conversationId={conversationId} code={item.code} message={item.message} />
                </Banner>
              )
            }
            // Translate only the code: CLI messages contain details catalogs cannot know, such as
            // quota reset times. Unknown codes have no title and rely on the message.
            const title = translateError(item.code, '')
            const detail = ERROR_DETAILS[item.code]
            const message = title && detail ? detail(item.message) : item.message
            if (!phone) {
              const said = <>
                {message ? <p className={cx('whitespace-pre-wrap', !title && 'text-ink')}>{message}</p> : null}
                {!linked && hostFix(item.code)}
              </>
              return !linked && item.id === lastCut && canDecide
                ? <CutTurn key={item.id} conversationId={conversationId} code={item.code} title={title || undefined}>{said}</CutTurn>
                : <ThreadError key={item.id} code={item.code} title={title || undefined}>{said}</ThreadError>
            }
            return (
              <Banner key={item.id} tone={item.recoverable ? 'caution' : 'critical'}>
                {title ? <span className="font-medium">{title}</span> : null}
                {title && message ? <br /> : null}
                {message ? <span className="whitespace-pre-wrap break-words">{message}</span> : null}
                {!linked && hostFix(item.code)}
                {!linked && item.id === lastCut && canDecide ? <RestartResume conversationId={conversationId} /> : null}
              </Banner>
            )
          }
          case 'task':
            return <TaskResult key={item.id} item={item} />
          case 'plan_progress':
            return <PlanProgress key={item.id} item={item} />
          case 'diff':
            return <DiffCard key={item.id} item={item} conversationId={conversationId} />
          case 'notice': {
            if (item.code === AUTO_REVIEW_DENIED_NOTICE) {
              return <AutoReviewDenialNotice key={item.id} conversationId={conversationId} item={item} canDecide={canDecide} agentSessionId={agentSessionId} />
            }
            // Claude Code's reason is a sentence or two: read from the left, under the call it is about.
            if (item.code === PERMISSION_AUTO_ACCEPTED_NOTICE) {
              if (!phone) return <ThreadNote key={item.id} icon={<ShieldOff size={14} aria-hidden="true" />} data-auto-accepted="">{noticeText(item)}</ThreadNote>
              return (
                <p key={item.id} className="flex items-start gap-2 py-0.5 text-xs text-ink-faint" data-auto-accepted>
                  <ShieldOff size={13} className="mt-0.5 shrink-0" aria-hidden />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{noticeText(item)}</span>
                </p>
              )
            }
            if (!phone) return item.code === USAGE_LIMIT_STOP_NOTICE && canDecide
              ? <UsageLimitStop key={item.id} details={item.details}>{noticeText(item)}</UsageLimitStop>
              : <ThreadRule key={item.id}>{noticeText(item)}</ThreadRule>
            const line = (
              <div key={item.id} className="flex items-center gap-3 py-1">
                <span className="h-px flex-1 bg-line" />
                <span className="text-[0.6875rem] text-ink-faint">{noticeText(item)}</span>
                <span className="h-px flex-1 bg-line" />
              </div>
            )
            // The resume after a limit is asked for where it is missed, by the one whose setting decides.
            if (item.code !== USAGE_LIMIT_STOP_NOTICE || !canDecide) return line
            return (
              <div key={item.id} className="flex flex-col items-center">
                {line}
                <UsageResumeNudge details={item.details} />
              </div>
            )
          }
        }
  }
}

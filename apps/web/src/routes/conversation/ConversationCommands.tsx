import {
  ArrowRightLeft,
  FileText,
  FolderInput,
  FolderPlus,
  GaugeCircle,
  Info,
  ListChecks,
  ListTree,
  MessageCircleQuestion,
  Target,
  Search,
  Share2,
  Shrink,
  Square,
  SquareKanban,
} from 'lucide-react'
import type { ConversationDto, ConversationStatus } from '@sillage/protocol'
import { interruptConversation } from '../../lib/conversations'
import { useFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { useReviewAction } from '../../lib/review-guides'
import { useConversationWorktree } from '../../lib/worktrees'
import { usePublishSessionCommands } from '../../lib/session-commands'
import type { ConversationDialogState } from './use-conversation-dialogs'

/**
 * The toolbar's actions, offered to the search palette under the same conditions. Listed
 * here rather than derived from the buttons: several toggle or change label with state,
 * while a palette row names one action.
 *
 * A hook cannot follow the page's early return, so the published list is a rendered element.
 */
export function ConversationCommands({
  conversationId,
  conversation,
  status,
  isOwner,
  canCompact,
  compactBusy,
  canMove,
  canAskAside,
  canManageGoal,
  turnOpen,
  lastChangeKey,
  compact,
  showCard,
  dialogs,
}: {
  conversationId: string
  conversation: ConversationDto
  status: ConversationStatus
  isOwner: boolean
  canCompact: boolean
  compactBusy: boolean
  canMove: boolean
  canAskAside: boolean
  canManageGoal: boolean
  turnOpen: boolean
  /** Latest turn that changed files, null when none is loaded. */
  lastChangeKey: string | null
  compact: () => Promise<void>
  showCard: () => void
  dialogs: ConversationDialogState
}) {
  const t = useTranslate()
  const features = useFeatures()
  const reviewOf = useReviewAction(conversation)
  const tree = useConversationWorktree(conversation)
  // A worktree is reviewed whole; elsewhere, what the last turn did.
  const review = tree?.state === 'dirty' || tree?.state === 'unmerged'
    ? reviewOf({ scope: 'branch', path: tree.path })
    : lastChangeKey ? reviewOf({ scope: 'turn', turnKey: lastChangeKey }) : null
  usePublishSessionCommands([
    { key: 'find', label: t('conversation.search'), icon: <Search size={15} className="roomy:size-4" />, run: () => dialogs.setFindOpen(true) },
    ...(canManageGoal
      ? [{ key: 'goal', label: t('goal.title'), icon: <Target size={15} className="roomy:size-4" />, run: () => dialogs.setGoalOpen(true) }]
      : []),
    ...(canAskAside
      ? [{ key: 'side-question', label: t('conversation.aside.open'), icon: <MessageCircleQuestion size={15} className="roomy:size-4" />, run: () => dialogs.setSideQuestionOpen(true) }]
      : []),
    ...(isOwner && features('sharing') ? [{ key: 'export', label: t('export.title'), icon: <Share2 size={15} className="roomy:size-4" />, run: () => dialogs.setExportOpen(true) }] : []),
    // Summarizing during a turn would discard context still being changed.
    ...(canCompact && !compactBusy && status === 'idle'
      ? [{ key: 'compact', label: t('conversation.compact.action'), icon: <Shrink size={15} className="roomy:size-4" />, run: () => void compact() }]
      : []),
    ...(isOwner && turnOpen
      ? [{ key: 'interrupt', label: t('composer.interrupt'), icon: <Square size={13} className="roomy:size-3.5" />, run: () => void interruptConversation(conversationId) }]
      : []),
    ...(review ? [{ key: 'review', label: t(review.guide ? 'review.open' : 'review.launch.action'), icon: <ListChecks size={15} className="roomy:size-4" />, run: review.open }] : []),
    ...(features('handoff') ? [{ key: 'handoff', label: t('conversation.handoff.menu'), icon: <ArrowRightLeft size={15} className="roomy:size-4" />, run: () => dialogs.setHandoffOpen(true) }] : []),
    ...(canMove ? [{ key: 'move', label: t(conversation.projectId ? 'conversation.move.title' : 'discussions.project.move'), icon: <FolderInput size={15} className="roomy:size-4" />, run: () => dialogs.setMoveProjectOpen(true) }] : []),
    ...(!conversation.projectId
      ? [{ key: 'create-project', label: t('discussions.project.create'), icon: <FolderPlus size={15} className="roomy:size-4" />, run: () => dialogs.setCreateProjectOpen(true) }]
      : []),
    ...(conversation.card && features('board')
      ? [{ key: 'card-show', label: t('conversation.card.show', { number: conversation.card.number }), icon: <SquareKanban size={15} className="roomy:size-4" />, run: showCard }]
      : []),
    { key: 'turns', label: t('toolbar.tool.turns'), icon: <ListTree size={15} className="roomy:size-4" />, run: () => dialogs.setTurnsOpen(true) },
    { key: 'details', label: t('conversation.meta.details'), icon: <Info size={15} className="roomy:size-4" />, run: () => dialogs.setMetaOpen(true) },
    { key: 'usage', label: t('conversation.usage.title'), icon: <GaugeCircle size={15} className="roomy:size-4" />, run: () => dialogs.setUsageOpen(true) },
    { key: 'instructions', label: t(conversation.projectId ? 'search.session.instructions' : 'discussions.context'), icon: <FileText size={15} className="roomy:size-4" />, run: () => dialogs.setInstructionsOpen(true) },
  ])
  return null
}

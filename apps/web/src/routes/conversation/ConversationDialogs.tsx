import { Suspense, useEffect } from 'react'
import type { AgentConfig, ClaudeAccountDto, ConversationDto, HandoffDto, WorktreeDto } from '@sillage/protocol'
import type { ChatState } from '@sillage/protocol/chat-state'
import { CardLinkDialog } from '../../components/chat/CardLinkDialog'
import { CreateProjectDialog } from '../../components/chat/CreateProjectDialog'
import { requestReview, useReviewRequest } from '../../lib/review-guides'
import { HandoffDialog } from '../../components/chat/HandoffDialog'
import { MoveProjectDialog } from '../../components/chat/MoveProjectDialog'
import { RestoreCheckpointDialog } from '../../components/chat/RestoreCheckpointDialog'
import { UsagePanel } from '../../components/chat/UsagePanel'
import { InstructionsDialog } from '../../components/instructions/InstructionsDialog'
import { ForkDialog } from '../../components/chat/ForkDialog'
import { useSessionAccountName } from '../../lib/account-name'
import type { MessageItem } from '../../lib/chat-fold'
import { lazyWithReload } from '../../lib/lazy-reload'
import { usageAccountOf } from '../../lib/usage'
import { usePhoneLayout } from '../../lib/viewport'
import { ConversationDetailsDialog } from './ConversationDetailsDialog'
import type { ConversationDialogState } from './use-conversation-dialogs'

const ReviewDialog = lazyWithReload(() => import('../../components/chat/ReviewDialog').then((module) => ({ default: module.ReviewDialog })))
const ExportDialog = lazyWithReload(() => import('../../components/chat/ExportDialog'))

/** Every dialog the conversation screen opens, in their original document order. */
export function ConversationDialogs({
  conversationId,
  conversation,
  config,
  isOwner,
  state,
  worktree,
  origin,
  continued,
  handoff,
  billingAccount,
  showCard,
  forking,
  forkTarget,
  setForkTarget,
  fork,
  dialogs,
}: {
  conversationId: string
  conversation: ConversationDto
  config: AgentConfig
  isOwner: boolean
  state: ChatState
  worktree: WorktreeDto | undefined
  origin: ConversationDto | undefined
  continued: ConversationDto | undefined
  handoff: HandoffDto | undefined
  billingAccount: ClaudeAccountDto | null | undefined
  showCard: () => void
  forking: boolean
  forkTarget: MessageItem | null
  setForkTarget: (target: MessageItem | null) => void
  fork: (message: MessageItem) => Promise<void>
  dialogs: ConversationDialogState
}) {
  const { restoreTarget, setRestoreTarget } = dialogs

  const phone = usePhoneLayout()
  // A phone's sheet has the account beside it, in the session's own.
  const accountName = useSessionAccountName(conversation, !phone && dialogs.usageOpen)

  const reviewTarget = useReviewRequest()
  // A request belongs to the conversation it was made in.
  useEffect(() => () => requestReview(null), [conversationId])

  return (
    <>
      {conversation.projectId && isOwner ? (
        <CardLinkDialog
          conversation={{ ...conversation, projectId: conversation.projectId }}
          open={dialogs.cardLinkOpen}
          onClose={() => dialogs.setCardLinkOpen(false)}
          onLinked={showCard}
        />
      ) : null}
      <InstructionsDialog
        open={dialogs.instructionsOpen}
        onOpenChange={dialogs.setInstructionsOpen}
        projectId={conversation.projectId}
      />
      <ConversationDetailsDialog
        open={dialogs.metaOpen}
        onOpenChange={dialogs.setMetaOpen}
        conversation={conversation}
        state={state}
        worktree={worktree}
        origin={origin}
        continued={continued}
        handoff={handoff}
        billingAccount={billingAccount}
      />

      <UsagePanel agent={conversation.agent} account={usageAccountOf(config)} accountLabel={accountName} open={dialogs.usageOpen} onOpenChange={dialogs.setUsageOpen} />

      <RestoreCheckpointDialog
        conversationId={conversationId}
        checkpoint={restoreTarget?.checkpoint ?? null}
        undo={restoreTarget?.undo ?? false}
        openerText={restoreTarget?.checkpoint.openerText ?? ''}
        onClose={() => setRestoreTarget(null)}
      />

      <ForkDialog open={forkTarget !== null} busy={forking} close={() => setForkTarget(null)}
        confirm={() => { if (forkTarget) void fork(forkTarget) }} />

      {dialogs.createProjectOpen ? <CreateProjectDialog source={conversation} onOpenChange={dialogs.setCreateProjectOpen} /> : null}
      {dialogs.handoffOpen ? (
        <HandoffDialog open={dialogs.handoffOpen} onOpenChange={dialogs.setHandoffOpen} source={conversation} />
      ) : null}
      {reviewTarget && isOwner ? <Suspense fallback={null}><ReviewDialog source={conversation} target={reviewTarget} onClose={() => requestReview(null)} /></Suspense> : null}
      {dialogs.moveProjectOpen ? <MoveProjectDialog source={conversation} onClose={() => dialogs.setMoveProjectOpen(false)} /> : null}
      {dialogs.exportOpen && <Suspense fallback={null}><ExportDialog source={conversation} onClose={() => dialogs.setExportOpen(false)} /></Suspense>}
    </>
  )
}

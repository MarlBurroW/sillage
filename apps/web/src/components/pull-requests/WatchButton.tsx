import { useState } from 'react'
import type { ConversationDto, WorktreePullRequest } from '@sillage/protocol'
import { useConversation } from '../../lib/conversations'
import { useFeature } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { usePullRequestProject, useSessionPullRequests, watching } from '../../lib/pull-requests'
import { decodeScope, type WorkspaceScope } from '../../lib/workspace-scope'
import { useConversationWorktree } from '../../lib/worktrees'
import { IconButton } from '../ui'
import { TooltipButton } from '../ui/Tooltip'
import { WatchChecks, WatchDialog, WatchIcon, watchStatus } from './WatchDialog'

export function GitWatchButton({ scope }: { scope: WorkspaceScope }) {
  const { kind, id } = decodeScope(scope)
  const enabled = useFeature('pullRequestWatch')
  const { data: session } = useConversation(enabled && kind === 'conversation' ? id : undefined)
  const project = usePullRequestProject(session?.projectId ?? '', !!session?.isOwner)
  const tree = useConversationWorktree({ id, projectId: session?.projectId ?? null })
  if (!enabled || !session?.isOwner || !project.data?.repo) return null
  return <WatchButton conversation={session} pull={tree?.pullRequest} compact />
}

/** Without a worktree the thread shows a row only for an ongoing watch. */
export function WatchButton({ conversation, pull, compact, standalone }: {
  conversation: ConversationDto
  pull?: WorktreePullRequest | null
  compact?: boolean
  standalone?: boolean
}) {
  const t = useTranslate()
  const watches = useSessionPullRequests(conversation)
  const [open, setOpen] = useState(false)
  const suggested = pull?.state === 'draft' || pull?.state === 'open' ? pull.url : undefined
  const watch = watches?.find((row) => row.url === suggested?.toLowerCase() && watching(row)) ?? watches?.find(watching)
  if (!conversation.projectId || !watches || (!open && !watch && (!compact && !suggested || conversation.archivedAt !== null))) return null
  const label = watch ? [t('pr.title'), `#${watch.number}`, watchStatus(watch),
    watch.checks !== 'none' && watch.checks !== 'unknown' ? t(`worktrees.pr.checks.${watch.checks}`) : null,
    watch.issue ? t(`pr.issue.${watch.issue}`) : null].filter(Boolean).join(' · ') : t('pr.watch')
  const button = compact ? (
    <IconButton size="sm" label={label} onClick={() => setOpen(true)}><WatchIcon watch={watch} /></IconButton>
  ) : (
    <TooltipButton type="button" aria-label={label} title={label} onClick={() => setOpen(true)}
      className="flex h-11 min-w-0 shrink-0 items-center gap-1.5 rounded-sm px-1 text-xs text-ink-soft hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent md:h-8 pointer-coarse:h-11">
      <WatchIcon watch={watch} size={14} />
      {watch ? <><span className="font-medium">#{watch.number}</span><WatchChecks watch={watch} compact />
        <span className={standalone ? 'text-ink-faint' : 'hidden text-ink-faint @min-[40rem]/thread:inline'}>{watchStatus(watch)}</span></>
        : <span className="hidden @min-[30rem]/thread:inline">{label}</span>}
    </TooltipButton>
  )
  return <>
    {standalone ? <section aria-label={t('pr.title')} className="flex min-h-9 shrink-0 items-center border-b border-line bg-sunken/40 px-3">{button}</section> : button}
    {open ? <WatchDialog watches={watches} initial={watch?.id} onClose={() => setOpen(false)}
      session={{ conversationId: conversation.id, projectId: conversation.projectId, suggested }} /> : null}
  </>
}

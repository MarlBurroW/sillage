import { FolderGit2, GitBranch } from 'lucide-react'
import type { ReactNode } from 'react'
import { worktreeDisplayState, type ConversationDto, type ProjectDto, type WorktreeStatusDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useConversationWorktree, useWorktreeStatuses } from '../../lib/worktrees'
import { WorktreeStateIcon } from '../WorktreeTag'

/** Where a session works, as its line and its sheet both show it. */
export interface SessionPlace {
  /** The state of its tree, in the icon and colour it has everywhere. */
  icon: (size: number) => ReactNode
  branch: string
  state: string
  /** Something to settle that the icon does not say: a conflict to come. */
  warning: string | null
  /** What was delivered, or kept: the sheet has room for it. */
  detail: string | null
  /** The detail says the state already, and where it went. */
  delivered: boolean
  /** Changes nobody committed in the project's own folder, which has no state icon to say so. */
  dirty: boolean
  /** The Git panel shows this very place; otherwise only the list of worktrees does. */
  here: boolean
  tree: WorktreeStatusDto | null
  base: string | null
}

/** Null outside a project, in a project without Git, and until the first answer. */
export function useSessionPlace(conversation: ConversationDto, project: ProjectDto | undefined): SessionPlace | null {
  const t = useTranslate()
  const tree = useConversationWorktree(conversation)
  const { data, dataUpdatedAt } = useWorktreeStatuses(conversation.projectId)
  const base = data?.base ?? null
  if (!conversation.projectId) return null

  if (tree) {
    const shown = worktreeDisplayState(tree)
    const delivered = (shown === 'merged' || shown === 'unpushed') && base ? t(`worktrees.conversation.${shown}`, { base }) : null
    const kept = tree.kept > 0 ? t(tree.kept > 1 ? 'worktrees.kept.many' : 'worktrees.kept.one', { count: tree.kept }) : null
    return {
      icon: (size) => <WorktreeStateIcon state={shown} size={size} />,
      branch: tree.branch ?? tree.name,
      state: t(`worktrees.state.${shown}`),
      warning: tree.conflicts && base ? t('worktrees.conflicts', { base }) : null,
      detail: [delivered, kept].filter(Boolean).join(' · ') || null,
      delivered: delivered !== null,
      dirty: false,
      here: tree.state !== 'missing' && (tree.conversations.some((entry) => entry.id === conversation.id && entry.link === 'worktree') || (tree.id !== null && tree.id === conversation.worktreeId)),
      tree,
      base,
    }
  }
  if (conversation.worktreeId) {
    // Deleted trees may remain a session's folder: say so once the list is known to lack it. One read
    // before the session began knows nothing of a tree made with it.
    if (!data || dataUpdatedAt < conversation.createdAt) return null
    return {
      icon: (size) => <FolderGit2 size={size} aria-hidden className="shrink-0 text-critical" />,
      branch: t('worktrees.conversation.missing'), state: '', warning: null, detail: null, delivered: false, dirty: false, here: false, tree: null, base,
    }
  }
  const git = project?.git
  if (!git) return null
  return {
    icon: (size) => <GitBranch size={size} aria-hidden className="shrink-0 text-ink-faint" />,
    branch: git.branch === 'HEAD' ? t('conversation.workspace.detached') : git.branch,
    state: git.isDirty ? t('worktrees.state.dirty') : '',
    warning: null, detail: null, delivered: false, dirty: git.isDirty, here: true, tree: null, base,
  }
}

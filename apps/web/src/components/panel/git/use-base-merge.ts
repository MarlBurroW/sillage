import { useNavigate } from 'react-router-dom'
import type { GitActionDto, GitRepoStatusDto, WorktreeStatusDto } from '@sillage/protocol'
import { useConversation } from '../../../lib/conversations'
import { useGitAction, useGitStatus, useRefreshGit } from '../../../lib/git'
import { useTranslate } from '../../../lib/i18n'
import { setPanelOpen, setPanelTab } from '../../../lib/panel'
import { decodeScope, projectScope } from '../../../lib/workspace-scope'
import { useConversationWorktree, useWorktreeStatuses } from '../../../lib/worktrees'
import { failureNotice, useGitPane } from './context'

interface BaseMerge {
  projectId: string
  tree: WorktreeStatusDto
  base: string
  branch: string
  /** Null where the project's folder is on another branch: git merges into what is checked out. */
  merge: (() => void) | null
  busy: boolean
  /** Merged from here, and `tree` does not know it yet. */
  landed: boolean
}

/**
 * What the branch of a session's worktree brings to the project's own: its commits are merged from
 * the project's folder, where that branch is checked out. Null outside a worktree.
 */
export function useBaseMerge(repo: GitRepoStatusDto): BaseMerge | null {
  const t = useTranslate()
  const navigate = useNavigate()
  const { scope, notify } = useGitPane()
  const { kind, id } = decodeScope(scope)
  const { data: conversation } = useConversation(kind === 'conversation' ? id : undefined)
  const projectId = conversation?.projectId ?? null
  const tree = useConversationWorktree({ id, projectId })
  const statuses = useWorktreeStatuses(projectId)
  const base = statuses.data?.base ?? null
  // A tree the session only wrote in is not the folder this panel shows.
  const here = tree?.conversations.some((entry) => entry.id === id && entry.link === 'worktree') ?? false
  const branch = repo.branch
  const waiting = here && branch !== null && branch === tree?.branch && branch !== base && (tree?.ahead ?? 0) > 0
  const home = projectScope(projectId ?? '')
  const there = useGitStatus(home, waiting && projectId !== null)
  const action = useGitAction<{ ref: string }, GitActionDto>(home, 'merge')
  const abort = useGitAction(home, 'abort')
  const refresh = useRefreshGit(scope)
  // The list of worktrees answers with what it knew, then with what the merge made of it: until then
  // the branch still reads as ahead, and the same merge would be offered again.
  const landed = action.data?.conflicts === false && !(statuses.data?.fresh && statuses.dataUpdatedAt > action.submittedAt)

  if (!tree || !projectId || !base || !here || branch === null || branch !== tree.branch) return null

  const merge = () => action.mutate({ ref: branch }, {
    onSuccess: (result) => {
      refresh()
      notify(result.conflicts ? {
        tone: 'critical',
        text: t('git.base.conflicts', { base }),
        actions: [
          { label: t('git.operation.abort'), run: () => abort.mutate(undefined, { onError: (error) => notify(failureNotice(error, t('git.action.failed'))) }) },
          { label: t('git.base.open'), run: () => { setPanelTab('git'); setPanelOpen(true); void navigate(`/p/${projectId}`) } },
        ],
      } : { tone: 'positive', text: t('git.base.merged', { name: branch, base }) })
    },
    onError: (error) => notify(failureNotice(error, t('git.action.failed'))),
  })

  return { projectId, tree, base, branch, busy: action.isPending, landed, merge: waiting && there.data?.repo?.branch === base ? merge : null }
}

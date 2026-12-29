import { BrushCleaning, FileCheck, GitCompare, ListChecks } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { ConversationDto, ProjectDto, WorktreeDto } from '@sillage/protocol'
import { useSessionPlace } from '../../components/phone/session-place'
import { WatchChecks, WatchIcon, watchStatus } from '../../components/pull-requests/watch-marks'
import { useSessionWatch } from '../../components/pull-requests/WatchButton'
import { BarPiece, MenuItem, useAfterMenu, type BarKey } from '../../components/ui'
import { WorktreeStateIcon } from '../../components/WorktreeTag'
import { useFeature } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { setPanelOpen, setPanelTab } from '../../lib/panel'
import { usePullRequestProject } from '../../lib/pull-requests'
import { useReviewAction } from '../../lib/review-guides'
import { WatchDialog, WorktreeCleanupDialog, WorktreeLeftoversDialog } from '../../components/windows'

function openGit(): void {
  setPanelTab('git')
  setPanelOpen(true)
}

/**
 * Where a session works, for its bar: the branch and the pull request it follows in the context
 * line, with the state of the tree in words: its icon alone has to be learnt. Then the keys that apply
 * to them now. A tree with nothing left to do shows none, and cleaning one up, which is not something
 * to ask an agent, is written beside the state it follows from.
 */
export function useWorktreeKeys(conversation: ConversationDto, { project, worktree, canClean }: {
  project: ProjectDto | undefined
  /** Known before the state of the trees, which Git has to be asked for. */
  worktree: WorktreeDto | undefined
  canClean: boolean
}): { context: ReactNode; keys: BarKey[]; more: ReactNode; windows: ReactNode } {
  const t = useTranslate()
  const [over, setOver] = useState<{ window: 'watch' | 'leftovers' | 'clean'; path?: string } | null>(null)
  const place = useSessionPlace(conversation, project)
  const reviewOf = useReviewAction(conversation)
  const tree = place?.tree ?? null
  const watched = useSessionWatch(conversation, tree?.pullRequest)
  const watching = useFeature('pullRequestWatch')
  const repository = usePullRequestProject(conversation.projectId ?? '', watching && conversation.isOwner)
  const { projectId } = conversation
  if (!projectId) return { context: null, keys: [], more: null, windows: null }

  const worktrees = `/p/${projectId}/worktrees`
  const follows = watched && (watched.watch || (watched.suggested && conversation.archivedAt === null)) ? watched : null
  // A merged or empty tree has nothing left to review, but its guide stays within reach.
  const review = tree && tree.state !== 'missing' ? reviewOf({ scope: 'branch', path: tree.path }) : null
  const files = tree ? tree.modified + tree.untracked : 0

  const keys: BarKey[] = []
  if (review && (review.guide || tree?.state === 'unmerged' || tree?.state === 'dirty')) {
    keys.push({ id: 'review', icon: <ListChecks size={18} />, label: t(review.guide ? 'review.open' : 'review.launch.action'), onSelect: review.open })
  }
  // The panel reads the session's own folder: a tree it only wrote in is not what it would show.
  if (tree && place?.here) keys.push({ id: 'changes', icon: <GitCompare size={18} />, label: t('git.changes.title'), count: files || undefined, onSelect: openGit })

  const told = place && tree ? [
    t('conversation.workspace.branch', { branch: place.branch }), place.delivered ? null : place.state, place.detail, place.warning,
    place.here ? null : t('worktrees.conversation.edited', { name: tree.name }), tree.path,
  ] : []
  const context = <>
    {place && tree ? (
      // A folder that is gone is said in words: the session has nowhere left to work.
      <BarPiece wide tone={tree.state === 'missing' ? 'critical' : undefined} to={worktrees} icon={place.icon(12)} label={told.filter(Boolean).join(' · ')} data-session-place>
        <span className="font-mono">{place.branch}</span>{tree.state === 'missing' ? <span className="ml-1.5">{place.state}</span> : null}
      </BarPiece>
    ) : place && conversation.worktreeId ? (
      <BarPiece tone="critical" to={worktrees} icon={<WorktreeStateIcon state="missing" size={12} />} label={t('worktrees.conversation.overview')} data-session-place>{place.branch}</BarPiece>
    ) : place ? (
      <BarPiece wide onSelect={openGit} icon={place.icon(12)} data-session-place
        label={[t('conversation.meta.projectFolder'), t('conversation.workspace.branch', { branch: place.branch }), place.dirty ? t('conversation.workspace.dirty') : null, project?.workspacePath].filter(Boolean).join(' · ')}>
        <span className="font-mono">{place.branch}</span>{place.dirty ? <span aria-hidden="true" className="ml-1 inline-block size-1.5 rounded-full bg-caution align-middle" /> : null}
      </BarPiece>
    ) : worktree?.git ? (
      // Its state is on the way: the branch does not wait for it.
      <BarPiece wide to={worktrees} icon={<WorktreeStateIcon state="unknown" size={12} />} label={t('worktrees.conversation.overview')} data-session-place><span className="font-mono">{worktree.git.branch}</span></BarPiece>
    ) : null}
    {/* Read with the place itself, and first to leave a narrow bar: the icon beside the branch still says it. */}
    {place && tree && tree.state !== 'missing' ? <BarPiece secondary data-session-tree-state={tree.state}>{[place.delivered ? null : place.state, place.detail].filter(Boolean).join(' · ')}</BarPiece> : null}
    {canClean && tree?.state === 'leftovers' ? (
      <BarPiece onSelect={() => setOver({ window: 'leftovers', path: tree.path })} icon={<FileCheck size={12} />} data-session-leftovers>{t('worktrees.leftovers.review')}</BarPiece>
    ) : null}
    {canClean && tree && (tree.state === 'merged' || tree.state === 'missing') ? (
      <BarPiece onSelect={() => setOver({ window: 'clean', path: tree.path })} icon={<BrushCleaning size={12} />} label={`${t('worktrees.clean')} ${t('worktrees.clean.what')}`} data-session-clean>{t('worktrees.clean')}</BarPiece>
    ) : null}
    {follows ? (
      <BarPiece onSelect={() => setOver({ window: 'watch' })} icon={<WatchIcon watch={follows.watch} size={12} />} label={follows.label} data-session-watch>
        {follows.watch ? <span className="inline-flex items-center gap-1">#{follows.watch.number}<WatchChecks watch={follows.watch} compact /><span className="text-ink-faint">{watchStatus(follows.watch)}</span></span> : t('pr.watch')}
      </BarPiece>
    ) : null}
  </>

  const close = () => setOver(null)
  return {
    context, keys,
    // Nothing of this branch to follow yet: the bar stays light, and the way to a request by its address is with the rest.
    more: watched && !follows && conversation.isOwner && conversation.archivedAt === null && repository.data?.repo
      ? <WatchItem onOpen={() => setOver({ window: 'watch' })} /> : null,
    windows: <>
      {over?.window === 'watch' && watched ? <WatchDialog watches={watched.watches} initial={watched.watch?.id} onClose={close} session={watched.session} /> : null}
      {over?.window === 'leftovers' && tree?.path === over.path ? <WorktreeLeftoversDialog projectId={projectId} tree={tree!} base={place?.base ?? null} onClose={close} /> : null}
      {over?.window === 'clean' && tree?.path === over.path ? <WorktreeCleanupDialog projectId={projectId} tree={tree!} base={place?.base ?? null} onClose={close} /> : null}
    </>,
  }
}

function WatchItem({ onOpen }: { onOpen: () => void }) {
  const t = useTranslate()
  const after = useAfterMenu()
  return <MenuItem icon={<WatchIcon watch={undefined} size={16} />} onSelect={() => after(onOpen)}>{t('pr.watch')}</MenuItem>
}

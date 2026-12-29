import { useEffect, useState } from 'react'
import type { ConversationDto, WorktreeStatusDto } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { useUpdateCard } from '../../lib/cards'
import { translate } from '../../lib/i18n'
import { isBulkCleanable, treeFigure, useBulkCleanWorktrees, useCleanWorktree, useKeepWorktreeFiles, useWorktreeCleanupPlan } from '../../lib/worktrees'

const said = (error: unknown) => (error instanceof ApiRequestError ? error.message : String(error))

/**
 * Cleaning one tree: what would be lost, and the independently optional actions that go with it.
 * Reread plans on opening because active processes and sessions change. Move cards to Done through
 * normal client board actions, preserving human column choices and standard GitHub synchronization.
 */
export function useTreeCleanup(projectId: string, tree: WorktreeStatusDto, base: string | null, onClose: () => void) {
  const { data: plan, isPending: loading, error: planError } = useWorktreeCleanupPlan(projectId, tree.path)
  const clean = useCleanWorktree(projectId)
  const updateCard = useUpdateCard(projectId)
  const [deleteBranch, setDeleteBranch] = useState(true)
  const [archiveSessions, setArchiveSessions] = useState(true)
  const [stopServices, setStopServices] = useState(true)
  const [cardDone, setCardDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Offer Done for open cards without imposing it: unchecked by default.
  useEffect(() => { setCardDone(false) }, [plan?.card?.id])

  const lost: string[] = []
  if (plan) {
    if (plan.modified > 0) lost.push(treeFigure('worktrees.modified', plan.modified))
    if (plan.untracked > 0) lost.push(treeFigure('worktrees.untracked', plan.untracked))
    if (plan.state === 'unmerged' && plan.ahead > 0 && base) {
      lost.push(translate(plan.ahead > 1 ? 'worktrees.clean.lostCommits.many' : 'worktrees.clean.lostCommits.one', { count: plan.ahead, base }))
    }
  }
  const run = () => {
    if (!plan) return
    setError(null)
    clean.mutate(
      { path: plan.path, deleteBranch: deleteBranch && plan.branchDeletable, archiveSessions, stopServices },
      {
        onSuccess: () => {
          if (cardDone && plan.card) updateCard.mutate({ id: plan.card.id, column: 'done' })
          onClose()
        },
        onError: (err) => setError(said(err)),
      },
    )
  }
  return {
    plan, loading, planError, lost, error, run,
    destructive: lost.length > 0 || plan?.state === 'dirty',
    // Busy only while something is being done: a preview that is loading or failed must leave
    // Cancel and Escape working, and only the confirmation waits for a plan.
    busy: clean.isPending || updateCard.isPending,
    deleteBranch, setDeleteBranch, archiveSessions, setArchiveSessions, stopServices, setStopServices, cardDone, setCardDone,
  }
}

const ACTIVE = new Set<ConversationDto['status']>(['running', 'awaiting_input'])

/**
 * Every tree with nothing left to lose, at once. Trees where a session is working stay out of the
 * selection and are listed with the reason; the server checks again on arrival, so this list is a
 * preview. Only sessions living in a tree are archived: a supervisor that merely wrote there keeps
 * going.
 */
export function useBulkCleanup(projectId: string, trees: WorktreeStatusDto[], base: string | null, byId: Map<string, ConversationDto>) {
  const bulk = useBulkCleanWorktrees(projectId)
  // Frozen at opening: list refreshes while the dialog is open must not move rows under the pointer.
  const [{ ready, busy }] = useState(() => {
    const living = (tree: WorktreeStatusDto) =>
      tree.conversations
        .filter((entry) => entry.link === 'worktree')
        .map((entry) => byId.get(entry.id))
        .filter((conversation): conversation is ConversationDto => conversation !== undefined && conversation.archivedAt === null)
    const candidates = trees.filter(isBulkCleanable).map((tree) => ({ tree, living: living(tree) }))
    return {
      ready: candidates.filter((entry) => !entry.living.some((c) => ACTIVE.has(c.status))),
      busy: candidates.filter((entry) => entry.living.some((c) => ACTIVE.has(c.status))),
    }
  })
  const [selected, setSelected] = useState(() => new Set(ready.map((entry) => entry.tree.path)))
  const [deleteBranch, setDeleteBranch] = useState(true)
  const [archiveSessions, setArchiveSessions] = useState(true)
  const [stopServices, setStopServices] = useState(true)
  const chosen = ready.filter((entry) => selected.has(entry.tree.path))
  return {
    ready, busy, selected, chosen,
    branches: chosen.filter((entry) => entry.tree.branch && entry.tree.branch !== base).length,
    sessions: chosen.reduce((sum, entry) => sum + entry.living.length, 0),
    progress: bulk.progress, items: bulk.items, error: bulk.error,
    deleteBranch, setDeleteBranch, archiveSessions, setArchiveSessions, stopServices, setStopServices,
    toggle: (path: string, on: boolean) =>
      setSelected((current) => {
        const next = new Set(current)
        if (on) next.add(path)
        else next.delete(path)
        return next
      }),
    toggleAll: () => setSelected(chosen.length === ready.length ? new Set() : new Set(ready.map((entry) => entry.tree.path))),
    run: () => bulk.run(chosen.map((entry) => entry.tree.path), { deleteBranch, archiveSessions, stopServices }),
  }
}

/**
 * Keeping the files a merged tree still holds sends back the fingerprint of the very list that was
 * shown: if an agent writes in the meantime, the server refuses rather than hide it.
 */
export function useKeepLeftovers(projectId: string, tree: WorktreeStatusDto, onClose: () => void) {
  const keep = useKeepWorktreeFiles(projectId)
  const [error, setError] = useState<string | null>(null)
  return {
    error,
    busy: keep.isPending,
    hidden: tree.modified + tree.untracked - tree.files.length,
    run: () => {
      if (!tree.fingerprint) return
      setError(null)
      keep.mutate({ path: tree.path, fingerprint: tree.fingerprint }, { onSuccess: onClose, onError: (err) => setError(said(err)) })
    },
  }
}

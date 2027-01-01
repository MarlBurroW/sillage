import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { MAX_BULK_CLEANUP_PATHS } from '@sillage/protocol'
import type {
  CardDto,
  ConversationDto,
  WorktreeBulkCleanupItemDto,
  WorktreeBulkCleanupResultDto,
  WorktreeCleanupPlanDto,
  WorktreeCleanupResultDto,
  WorktreeDto,
  WorktreeStatusDto,
  WorktreeStatusListDto,
} from '@sillage/protocol'
import { api } from './api'
import { translate } from './i18n'
import { queryKeys } from './query-keys'

/**
 * Project worktree progress: each tree compared with the default branch plus its associated
 * sessions. One project query shared by all sidebar rows; rendering never runs Git. The server may
 * return stale data while recalculating (`fresh: false`); retry once shortly afterward for the next
 * snapshot.
 */
export function worktreeStatusQuery(projectId: string | null | undefined) {
  return {
    queryKey: queryKeys.worktreeStatus.ofProject(projectId ?? ''),
    queryFn: () => api.get<WorktreeStatusListDto>(`/api/projects/${projectId}/worktrees/status`),
    enabled: Boolean(projectId),
    staleTime: 15_000,
    refetchInterval: (query: { state: { data?: WorktreeStatusListDto } }) => (query.state.data && !query.state.data.fresh ? 2_000 : false),
  }
}

export function useWorktreeStatuses(projectId: string | null | undefined) {
  return useQuery(worktreeStatusQuery(projectId))
}

/**
 * Conversation-associated tree for the sidebar row. Prefer its cwd (`worktree` link), otherwise the
 * tree the conversation wrote in most recently. The server list is sorted by urgency, which would
 * pin a long-lived session that prepared many trees to the worst one it once created rather than
 * to its latest work. Null for main-tree sessions, which need no extra label: contrast identifies
 * others.
 */
export function useConversationWorktree(conversation: (Pick<ConversationDto, 'id' | 'projectId'> & { worktreeId?: string | null }) | null): WorktreeStatusDto | null {
  const { data } = useWorktreeStatuses(conversation?.projectId)
  const id = conversation?.id
  const own = conversation?.worktreeId
  return useMemo(() => (data && id ? conversationWorktree(data, id, own) : null), [data, id, own])
}

/**
 * Same choice outside React, for views that read several projects at once. A list read between the
 * creation of a tree and that of its session has the first without knowing the second: `worktreeId`,
 * the folder the session was given, still finds it.
 */
export function conversationWorktree(list: WorktreeStatusListDto, conversationId: string, worktreeId?: string | null): WorktreeStatusDto | null {
  let edited: WorktreeStatusDto | null = null
  let editedAt = -1
  for (const tree of list.worktrees) {
    const link = tree.conversations.find((entry) => entry.id === conversationId)
    if (!link) continue
    if (link.link === 'worktree') return tree
    if (link.lastActiveAt > editedAt) {
      edited = tree
      editedAt = link.lastActiveAt
    }
  }
  return edited ?? (worktreeId ? list.worktrees.find((tree) => tree.id === worktreeId) : undefined) ?? null
}

/**
 * Trees a card's sessions show in the session list, deduplicated: sessions relaunched from the board
 * reuse the card's tree. In the server's order, most urgent first, so the first one says what is
 * left to do on the Git side. It describes the trees, not the card: sessions in the main tree have
 * none, and a merged tree does not mean the card is finished.
 */
export function useCardWorktrees(card: Pick<CardDto, 'projectId' | 'conversations'>): WorktreeStatusDto[] {
  const { data } = useWorktreeStatuses(card.projectId)
  return useMemo(() => {
    if (!data) return []
    const paths = new Set(card.conversations.map((session) => conversationWorktree(data, session.id)?.path))
    return data.worktrees.filter((tree) => paths.has(tree.path))
  }, [data, card.conversations])
}

/**
 * Which tab of the worktrees view a tree belongs to, and which count of the project line. Done:
 * nothing the base lacks (merged), only untracked files left to sort (leftovers), or the folder gone
 * (missing). Untouched trees stay in progress: usually launched a minute ago, a session is about to
 * work there.
 */
export type WorktreeGroup = 'active' | 'done'

export function worktreeGroup(tree: WorktreeStatusDto): WorktreeGroup {
  if (tree.state === 'merged') return tree.untouched ? 'active' : 'done'
  return tree.state === 'leftovers' || tree.state === 'missing' ? 'done' : 'active'
}

export function worktreeCounts(list: WorktreeStatusListDto | undefined): Record<WorktreeGroup, number> {
  const counts = { active: 0, done: 0 }
  for (const tree of list?.worktrees ?? []) counts[worktreeGroup(tree)] += 1
  return counts
}

export function useWorktrees(projectId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.worktrees.ofProject(projectId ?? ''),
    queryFn: () => api.get<WorktreeDto[]>(`/api/projects/${projectId}/worktrees`),
    enabled: Boolean(projectId),
    staleTime: 15_000,
  })
}

export function useCreateWorktree(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; baseRef: string }) =>
      api.post<WorktreeDto>(`/api/projects/${projectId}/worktrees`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.worktrees.ofProject(projectId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.worktreeStatus.ofProject(projectId) })
    },
  })
}

export function useBranches(projectId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.branches.ofProject(projectId),
    queryFn: () =>
      api.get<{ branches: string[]; current: string | null }>(
        `/api/projects/${projectId}/branches`,
      ),
    enabled: Boolean(projectId),
    staleTime: 30_000,
  })
}

/** Keeps the files shown for a merged tree; the server refuses with 409 if they changed since. */
export function useKeepWorktreeFiles(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { path: string; fingerprint: string }) =>
      api.post<void>(`/api/projects/${projectId}/worktrees/keep`, input),
    // Refused or not, the list shown is outdated or settled: reread it either way.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.worktreeStatus.ofProject(projectId) }),
  })
}

export function useForgetKeptFiles(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (path: string) =>
      api.delete<void>(`/api/projects/${projectId}/worktrees/keep?path=${encodeURIComponent(path)}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.worktreeStatus.ofProject(projectId) }),
  })
}

/** Cleanup preview for a tree, read when opening confirmation. */
export function useWorktreeCleanupPlan(projectId: string, path: string | null) {
  return useQuery({
    queryKey: ['worktree-cleanup', projectId, path],
    queryFn: () =>
      api.get<WorktreeCleanupPlanDto>(`/api/projects/${projectId}/worktrees/cleanup?path=${encodeURIComponent(path ?? '')}`),
    enabled: path !== null,
    // Reread on each opening: active processes within a tree can change minute to minute.
    staleTime: 0,
    gcTime: 0,
  })
}

export function useCleanWorktree(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { path: string; deleteBranch: boolean; archiveSessions: boolean; stopServices: boolean }) =>
      api.post<WorktreeCleanupResultDto>(`/api/projects/${projectId}/worktrees/cleanup`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.worktrees.ofProject(projectId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.worktreeStatus.ofProject(projectId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.branches.root() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.services.root() })
    },
  })
}

/** Trees a bulk cleanup may remove: done, minus leftovers, whose files need a look first. */
export function isBulkCleanable(tree: WorktreeStatusDto): boolean {
  return worktreeGroup(tree) === 'done' && tree.state !== 'leftovers'
}

/**
 * Cleans many trees in slices so the caller can show progress. Each slice is reassessed by the
 * server when it arrives; skipped and failed trees come back in the results rather than as errors.
 * A request that fails outright stops the run and keeps the results gathered so far.
 */
export function useBulkCleanWorktrees(projectId: string) {
  const queryClient = useQueryClient()
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [items, setItems] = useState<WorktreeBulkCleanupItemDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(
    async (paths: string[], options: { deleteBranch: boolean; archiveSessions: boolean; stopServices: boolean }) => {
      const gathered: WorktreeBulkCleanupItemDto[] = []
      setError(null)
      setItems(null)
      setProgress({ done: 0, total: paths.length })
      try {
        for (let start = 0; start < paths.length; start += MAX_BULK_CLEANUP_PATHS) {
          const slice = paths.slice(start, start + MAX_BULK_CLEANUP_PATHS)
          const result = await api.post<WorktreeBulkCleanupResultDto>(`/api/projects/${projectId}/worktrees/cleanup/bulk`, { paths: slice, ...options })
          gathered.push(...result.items)
          setProgress({ done: start + slice.length, total: paths.length })
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setItems(gathered)
        setProgress(null)
        void queryClient.invalidateQueries({ queryKey: queryKeys.worktrees.ofProject(projectId) })
        void queryClient.invalidateQueries({ queryKey: queryKeys.worktreeStatus.ofProject(projectId) })
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
        void queryClient.invalidateQueries({ queryKey: queryKeys.branches.root() })
        void queryClient.invalidateQueries({ queryKey: queryKeys.services.root() })
      }
    },
    [projectId, queryClient],
  )

  return { run, progress, items, error }
}

type TreeFigure =
  | 'worktrees.modified' | 'worktrees.untracked' | 'worktrees.ahead' | 'worktrees.behind' | 'worktrees.kept' | 'worktrees.files'
  | 'worktrees.clean.sessions' | 'worktrees.clean.services' | 'worktrees.clean.terminals'
  | 'worktrees.bulk.confirm' | 'worktrees.bulk.selected' | 'worktrees.bulk.branches' | 'worktrees.bulk.sessions' | 'worktrees.bulk.done'

/** So many files, commits, sessions: what trees hold and what their cleaning takes away, in words. */
export function treeFigure(of: TreeFigure, count: number): string {
  return translate(`${of}.${count > 1 ? 'many' : 'one'}`, { count })
}

/** The session living in a tree: its folder is the tree, so its tools read the tree's files and changes. */
export function treeSession(tree: WorktreeStatusDto): string | null {
  return tree.state === 'missing' ? null : tree.conversations.find((entry) => entry.link === 'worktree')?.id ?? null
}

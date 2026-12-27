import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useSyncExternalStore } from 'react'
import type {
  CheckpointFile, ConversationDto, CreateReviewGuideBody, ReviewExcerpt, ReviewGuideDetailDto, ReviewGuideDto, ReviewTarget,
} from '@sillage/protocol'
import { api } from './api'
import type { DiffHunk, DiffLine } from './diff'
import { useFeature } from './features'
import { showReviewGuide } from './panel'
import { queryKeys } from './query-keys'

/** Guided reviews: a change ordered into steps by an agent that did not write it. */

export function useReviewGuides(conversation: Pick<ConversationDto, 'id' | 'projectId'> | null | undefined) {
  const available = useFeature('git')
  const id = conversation?.id ?? ''
  return useQuery({
    queryKey: queryKeys.reviewGuides.ofConversation(id),
    queryFn: ({ signal }) => api.get<ReviewGuideDto[]>(`/api/conversations/${id}/review-guides`, signal),
    enabled: available && Boolean(conversation?.projectId),
    staleTime: 15_000,
  })
}

/** Adds what only a look at the repository tells: whether the branch moved since. */
export function useReviewGuide(id: string) {
  return useQuery({
    queryKey: queryKeys.reviewGuides.detail(id),
    queryFn: ({ signal }) => api.get<ReviewGuideDetailDto>(`/api/review-guides/${id}`, signal),
    staleTime: 5_000,
  })
}

/** Snapshots do not change: once read, a file's diff stays valid. */
export function useReviewFileDiff(guideId: string, path: string) {
  return useQuery({
    queryKey: queryKeys.reviewFileDiffs.file(guideId, path),
    queryFn: ({ signal }) => api.get<{ patch: string; truncated: boolean }>(`/api/review-guides/${guideId}/file-diff?${new URLSearchParams({ path })}`, signal),
    staleTime: Infinity,
  })
}

export function useCreateReviewGuide(conversationId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateReviewGuideBody) => api.post<ReviewGuideDto>(`/api/conversations/${conversationId}/review-guides`, body),
    onSuccess: (guide) => {
      client.setQueryData<ReviewGuideDto[]>(queryKeys.reviewGuides.ofConversation(conversationId), (list = []) => [guide, ...list.filter((entry) => entry.id !== guide.id)])
      showReviewGuide(guide.id)
    },
  })
}

export function useMarkReviewRead(guide: Pick<ReviewGuideDto, 'id' | 'conversationId'>) {
  const client = useQueryClient()
  const list = queryKeys.reviewGuides.ofConversation(guide.conversationId)
  return useMutation({
    mutationFn: (read: number[]) => api.patch<void>(`/api/review-guides/${guide.id}`, { read }),
    // At once: the next step opens on the same click.
    onMutate: (read) => client.setQueryData<ReviewGuideDto[]>(list, (entries) => entries?.map((entry) => (entry.id === guide.id ? { ...entry, read } : entry))),
    onError: () => client.invalidateQueries({ queryKey: list }),
  })
}

export function sameReviewTarget(a: ReviewTarget, b: ReviewTarget): boolean {
  return a.scope === 'turn' ? b.scope === 'turn' && a.turnKey === b.turnKey : b.scope === 'branch' && a.path === b.path
}

/**
 * The list is newest first: a guide being rewritten comes before the one it replaces. A rewrite
 * that failed does not: the earlier guide is still good.
 */
export function guideOf(guides: ReviewGuideDto[] | undefined, target: ReviewTarget): ReviewGuideDto | null {
  const matching = guides?.filter((guide) => sameReviewTarget(guide.target, target)) ?? []
  return matching.find((guide) => guide.state !== 'failed') ?? matching[0] ?? null
}

/** Change waiting for the launch dialog, asked from the thread, the worktree bar, the palette or the guide itself. */
let request: ReviewTarget | null = null
const listeners = new Set<() => void>()

export function requestReview(target: ReviewTarget | null): void {
  request = target
  for (const listener of listeners) listener()
}

export function useReviewRequest(): ReviewTarget | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => request,
    () => null,
  )
}

/**
 * One action wherever a change shows: open its guide, or offer to have one written. Null where it
 * would lead nowhere: a personal discussion, the Git feature off, a reader with no guide to open.
 */
export function useReviewAction(conversation: ConversationDto | null): (target: ReviewTarget) => { guide: ReviewGuideDto | null; open: () => void } | null {
  const available = useFeature('git') && Boolean(conversation?.projectId)
  const { data } = useReviewGuides(conversation)
  const isOwner = conversation?.isOwner ?? false
  return useCallback((target) => {
    const guide = guideOf(data, target)
    if (!available || (!guide && !isOwner)) return null
    return { guide, open: () => (guide ? showReviewGuide(guide.id) : requestReview(target)) }
  }, [available, data, isOwner])
}

/**
 * Rows of the diff an excerpt points at. The other side of the change comes along: lines removed
 * just before an added excerpt, or added just after a removed one, are what it replaces.
 */
export function excerptLines(hunks: DiffHunk[], excerpt: ReviewExcerpt): DiffLine[] {
  const numberOf = (line: DiffLine) => (excerpt.side === 'new' ? line.after : line.before)
  return hunks.flatMap(({ lines }) => {
    const inside = (line: DiffLine) => {
      const number = numberOf(line)
      return number !== null && number >= excerpt.start && number <= excerpt.end
    }
    let from = lines.findIndex(inside)
    if (from === -1) return []
    let to = lines.findLastIndex(inside)
    if (excerpt.side === 'new') while (lines[from - 1]?.kind === 'removed') from -= 1
    else while (lines[to + 1]?.kind === 'added') to += 1
    return lines.slice(from, to + 1)
  })
}

export function sumFiles(files: CheckpointFile[]): { added: number; removed: number } {
  return files.reduce((sum, file) => ({ added: sum.added + (file.added ?? 0), removed: sum.removed + (file.removed ?? 0) }), { added: 0, removed: 0 })
}

/** A remark on one line, kept on this device until sent. It carries its line, so it still reads after the change moved on. */
export interface ReviewRemark { path: string; line: DiffLine; comment: string }
export type ReviewRemarks = Record<string, ReviewRemark>

export const remarkKey = (path: string, line: DiffLine) => `${path}\0${line.after === null ? `-${line.before}` : line.after}\0${line.text}`

/** By change rather than by guide: a new review of the same change must not lose what was not sent yet. */
type Reviewed = Pick<ReviewGuideDto, 'conversationId' | 'target'>
const draftKey = ({ conversationId, target }: Reviewed) => `sillage.review.${conversationId}.${target.scope === 'turn' ? target.turnKey : target.path}`

export function readRemarks(guide: Reviewed): ReviewRemarks {
  try {
    return JSON.parse(localStorage.getItem(draftKey(guide)) ?? '{}') as ReviewRemarks
  } catch {
    return {}
  }
}

export function storeRemarks(guide: Reviewed, remarks: ReviewRemarks): void {
  try {
    if (Object.keys(remarks).length === 0) localStorage.removeItem(draftKey(guide))
    else localStorage.setItem(draftKey(guide), JSON.stringify(remarks))
  } catch {
    // Storage refused or full: the remarks live as long as the panel.
  }
}

import { useMemo, useState } from 'react'
import type { ReviewExcerpt, ReviewGuideDto } from '@sillage/protocol'
import { parseUnifiedDiff } from '../lib/diff'
import { excerptLines, useMarkReviewRead, useReviewFileDiff } from '../lib/review-guides'
import type { Remarking } from './RemarkableLines'

export interface ReviewStepsProps {
  guide: ReviewGuideDto
  remarking: Remarking
  /** Asks for another guide; absent for those who can only read, who mark no step either. */
  onAgain?: () => void
  stale: boolean
}

/** Which steps are unfolded, the first one left to read at the start, and which were read. */
export function useReviewSteps(guide: ReviewGuideDto) {
  const mark = useMarkReviewRead(guide)
  const [open, setOpen] = useState<ReadonlySet<number>>(() => {
    const first = guide.steps.findIndex((_, index) => !guide.read.includes(index))
    return new Set(first === -1 ? [] : [first])
  })
  const toggle = (index: number) => setOpen((current) => {
    const next = new Set(current)
    if (!next.delete(index)) next.add(index)
    return next
  })
  /** Folds the step and unfolds the next one left to read, whose place it answers. */
  const markRead = (index: number): number | null => {
    const read = [...guide.read, index]
    mark.mutate(read)
    const following = guide.steps.findIndex((_, at) => at > index && !read.includes(at))
    setOpen((current) => {
      const next = new Set(current)
      next.delete(index)
      if (following !== -1) next.add(following)
      return next
    })
    return following === -1 ? null : following
  }
  const markUnread = (index: number) => mark.mutate(guide.read.filter((entry) => entry !== index))
  return { open, toggle, markRead, markUnread }
}

export type ReviewStepsState = ReturnType<typeof useReviewSteps>

/** Quoted lines of a file, or the hunks of its whole diff without `excerpts`. */
export function useQuotedLines(guideId: string, path: string, excerpts: ReviewExcerpt[] | null) {
  const { data, error, isPending, refetch } = useReviewFileDiff(guideId, path)
  const parsed = useMemo(() => (data ? (parseUnifiedDiff(data.patch)[0] ?? null) : null), [data])
  const blocks = useMemo(() => {
    const hunks = parsed?.hunks ?? []
    return (excerpts ? excerpts.map((excerpt) => excerptLines(hunks, excerpt)) : hunks.map((hunk) => hunk.lines)).filter((lines) => lines.length > 0)
  }, [parsed, excerpts])
  return { data, error, isPending, parsed, blocks, retry: () => void refetch() }
}

import type { PullRequestDetailDto, PullRequestFileDto, PullRequestRef } from '@sillage/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigationType } from 'react-router-dom'
import { useCarriedState } from './carried-state'
import type { DiffLine } from './diff'
import { readRemarks, storeRemarks, withRemark, type ReviewRemarks } from './diff-remarks'
import { pullKey, remarksKeyOf, usePullLists, usePullRequest, usePullRequestFiles, usePullRequestSession } from './pull-request-inbox'
import { currentGuide, usePullReviewGuides } from './review-guides'

export type PullPart = 'talk' | 'guide' | 'files'

/** A session or a card opens in place of the page: Back finds the part it was opened from. */
const partsLeft = new Map<string, PullPart>()
let carried: { key: string; part: PullPart } | null = null

/** From one line of the queue to the next, one keeps to the same part: reading files, then files again. */
export function carryPart(from: string, to: string): void {
  carried = { key: to, part: partsLeft.get(from) ?? 'talk' }
}

/** What is being written on the lines of each, for as long as the app is open. Sent or not, a remark once kept is stored instead. */
const draftsOf = new Map<string, Map<string, string>>()

/** Lines unfolded on arrival: past this, choosing what to read first is the reader's. */
const OPEN_LINES = 400

export function initiallyOpen(files: PullRequestFileDto[]): Set<string> {
  const open = new Set<string>()
  let lines = 0
  for (const file of files) {
    lines += file.added + file.removed
    if (lines > OPEN_LINES && open.size > 0) break
    open.add(file.path)
  }
  return open
}

/**
 * Everything the page of a pull request knows and does, whichever way it is laid out: what GitHub
 * answers, the part one reads, the files unfolded, the remarks kept on this device until they are sent.
 */
export function usePullPage(refOf: PullRequestRef) {
  const key = remarksKeyOf(refOf)
  const detail = usePullRequest(refOf)
  const pull = detail.data
  const files = usePullRequestFiles(refOf, pull?.head)
  const session = usePullRequestSession({ repo: `${refOf.owner}/${refOf.name}`, number: refOf.number })
  const guides = usePullReviewGuides(refOf)
  const guide = currentGuide(guides.data)

  const returning = useNavigationType() === 'POP'
  const [part, setPartState] = useState<PullPart>(() => (carried?.key === key ? carried.part : returning ? partsLeft.get(key) : undefined) ?? 'talk')
  // Said once: opened again later, it starts on the discussion.
  useEffect(() => { if (carried?.key === key) carried = null }, [key])
  const setPart = (next: PullPart) => {
    partsLeft.set(key, next)
    setPartState(next)
  }

  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map())
  const defaults = useMemo(() => initiallyOpen(files.data?.files ?? []), [files.data])
  const open = useMemo(() => new Set(files.data?.files.map((file) => file.path).filter((path) => toggled.get(path) ?? defaults.has(path))), [files.data, toggled, defaults])
  const toggleFile = useCallback((path: string) => setToggled((current) => new Map(current).set(path, !(current.get(path) ?? defaults.has(path)))), [defaults])
  const openFile = useCallback((path: string) => setToggled((current) => new Map(current).set(path, true)), [])
  const foldAll = (fold: boolean) => setToggled(new Map(files.data?.files.map((file) => [file.path, !fold])))

  const [remarks, setRemarks] = useState(() => readRemarks(key))
  const [finishing, setFinishing] = useCarriedState(`review.open:${key}`, false)
  const [sent, setSent] = useState(false)
  const kept = useRef(remarks)
  const change = useCallback((next: ReviewRemarks) => {
    kept.current = next
    setRemarks(next)
    storeRemarks(key, next)
    setSent(false)
  }, [key])
  const saveRemark = useCallback((path: string, line: DiffLine, comment: string) => change(withRemark(kept.current, path, line, comment)), [change])
  const drafts = draftsOf.get(key) ?? new Map<string, string>()
  draftsOf.set(key, drafts)

  const count = Object.keys(remarks).length
  const active = pull?.state === 'open'
  return {
    detail, pull, files, session, guides, guide, part, setPart, open, toggleFile, openFile, foldAll,
    remarks, count, saveRemark: active ? saveRemark : undefined, drafts,
    finishing, setFinishing, sent,
    onSent: () => { change({}); setFinishing(false); setSent(true) },
    active,
    /** Something may be sent: a review, or on one's own pull request the remarks written. */
    reviews: active && (!pull?.mine || count > 0),
    merges: active && pull !== undefined && pull.mine && pull.canMerge,
  }
}

export type PullPage = ReturnType<typeof usePullPage>

/** The first of those still waiting for a review, once this one is done. */
export function useNextToReview(projectId: string | null, current: Pick<PullRequestDetailDto, 'repo' | 'number'>, wanted: boolean) {
  const { lists } = usePullLists(projectId, 'review')
  return wanted ? lists?.pulls.review?.find((pull) => pullKey(pull) !== pullKey(current)) ?? null : null
}

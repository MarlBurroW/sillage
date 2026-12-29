import type { PullRequestDetailDto, PullRequestEntryDto, PullRequestFileDto, PullRequestRef } from '@sillage/protocol'
import type { KeyboardEvent } from 'react'
import { usePullCommentDraft } from './card-drafts'
import type { DiffLine } from './diff'
import { hunksOf, remarksKeyOf, sideOf, useCommentPullRequest } from './pull-request-inbox'
import { useCurrentUser } from './session'
import { returnPublishes } from './viewport'

export type PullThread = Extract<PullRequestEntryDto, { kind: 'thread' }>

/** A comment, or an answer to a thread, being written: kept on this device until GitHub has it. */
export function usePullComment(refOf: PullRequestRef, replyTo?: number | null, onDone?: () => void) {
  const { data: user } = useCurrentUser()
  const { draft, setDraft, acknowledge } = usePullCommentDraft(user?.id ?? '', `${remarksKeyOf(refOf)}:${replyTo ?? ''}`)
  const comment = useCommentPullRequest(refOf)
  const text = draft?.body ?? ''
  const send = () => {
    if (!draft || !text.trim() || comment.isPending) return
    void comment.mutateAsync({ body: text.trim(), ...(replyTo ? { replyTo } : {}) })
      .then(() => { acknowledge(draft); onDone?.() })
      .catch(() => { /* Said under the field. */ })
  }
  return {
    text, send, busy: comment.isPending, error: comment.error,
    kept: draft !== null && draft !== undefined,
    setText: (body: string) => setDraft(body ? { body } : null),
    onKeyDown: (event: KeyboardEvent) => { if (returnPublishes(event)) { event.preventDefault(); send() } },
  }
}

export const threadsOf = (entries: PullRequestDetailDto['entries'] | undefined): PullThread[] => (entries ?? []).filter((entry) => entry.kind === 'thread')

const isLineOf = (thread: PullThread, line: DiffLine) => thread.side === sideOf(line) && thread.line === (line.after ?? line.before)

/** What was already said on a line, wherever the pull request's code shows. */
export function threadsByLine(entries: PullRequestDetailDto['entries'] | undefined): (path: string, line: DiffLine) => PullThread[] {
  const byPath = new Map<string, PullThread[]>()
  for (const thread of threadsOf(entries)) byPath.set(thread.path, [...byPath.get(thread.path) ?? [], thread])
  return (path, line) => byPath.get(path)?.filter((thread) => isLineOf(thread, line)) ?? []
}

/** The line a thread is about, between its two neighbours. Empty once the change moved away from it. */
export function linesAround(thread: PullThread, files: PullRequestFileDto[] | undefined): DiffLine[] {
  const file = thread.line === null ? undefined : files?.find((entry) => entry.path === thread.path)
  for (const { lines } of file ? hunksOf(file) : []) {
    const at = lines.findIndex((line) => isLineOf(thread, line))
    if (at !== -1) return lines.slice(Math.max(0, at - 1), at + 2)
  }
  return []
}

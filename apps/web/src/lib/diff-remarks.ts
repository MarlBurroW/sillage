import type { DiffLine } from './diff'

/** A remark on one line, kept on this device until sent. It carries its line, so it still reads after the change moved on. */
export interface ReviewRemark { path: string; line: DiffLine; comment: string }
export type ReviewRemarks = Record<string, ReviewRemark>

export const remarkKey = (path: string, line: DiffLine) => `${path}\0${line.after === null ? `-${line.before}` : line.after}\0${line.text}`

/** Drafts live under one key per reviewed change. */
export function readRemarks(key: string): ReviewRemarks {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') as ReviewRemarks
  } catch {
    return {}
  }
}

export function storeRemarks(key: string, remarks: ReviewRemarks): void {
  try {
    if (Object.keys(remarks).length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(remarks))
  } catch {
    // Storage refused or full: the remarks live as long as the screen.
  }
}

/** The drafts with this remark written, or taken back when it is empty. */
export function withRemark(remarks: ReviewRemarks, path: string, line: DiffLine, comment: string): ReviewRemarks {
  const next = { ...remarks }
  if (comment.trim()) next[remarkKey(path, line)] = { path, line, comment: comment.trim() }
  else delete next[remarkKey(path, line)]
  return next
}

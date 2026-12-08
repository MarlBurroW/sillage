import { useSyncExternalStore } from 'react'

/**
 * Place to show when a file opens: a content search result points at a match, a thread link at a
 * line or a range of lines. Held outside React
 * because the explorer requests it and the editor, mounted later once the file has loaded,
 * consumes it.
 */
export interface RevealTarget {
  line: number
  column: number
  length: number
  /** Last line of a range, selected whole from `line`; `length` is then ignored. */
  endLine?: number
}

/** Target of a thread link's location: `42` (whole line), `42-60` (range) or `42:5` (caret). */
export function lineTarget(spec: string): RevealTarget | null {
  const match = /^(\d+)(?:-(\d+)|:(\d+))?$/.exec(spec)
  if (!match) return null
  const line = Number(match[1])
  if (match[3]) return { line, column: Number(match[3]), length: 0 }
  return { line, column: 1, length: 0, endLine: match[2] ? Number(match[2]) : line }
}

const pending = new Map<string, RevealTarget>()
const listeners = new Set<() => void>()
const keyOf = (scope: string, path: string) => `${scope}\0${path}`

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function requestReveal(scope: string, path: string, target: RevealTarget): void {
  pending.set(keyOf(scope, path), target)
  emit()
}

export function clearReveal(scope: string, path: string): void {
  if (pending.delete(keyOf(scope, path))) emit()
}

export function useReveal(scope: string, path: string): RevealTarget | null {
  return useSyncExternalStore(subscribe, () => pending.get(keyOf(scope, path)) ?? null, () => null)
}

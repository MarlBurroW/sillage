import { useSyncExternalStore } from 'react'
import { compareVersions, parseVersion, releaseVersion, type WhatsNewState } from '@sillage/protocol'
import { HIGHLIGHTS, type Highlight } from './whats-new-highlights'

/**
 * Releases the window covers: those after `from` (excluded) up to `to`. With `from` null, the
 * releases of `to`'s line (0.52.0 to 0.52.1 for `to` 0.52.1), for an account that never saw the
 * window and for “See the news again”: a patch alone would hide what its line brought.
 */
export interface WhatsNewRange {
  from: string | null
  to: string
}

export type WhatsNewPlan =
  /** Nothing to do: an unreadable version, or one already seen. */
  | { kind: 'none' }
  /** Not now: a tour is under way and will be followed by the news. */
  | { kind: 'wait' }
  /** Remember the version without showing anything. */
  | { kind: 'record'; version: string }
  /** A patch release without highlights: a toast, its notes one click away. */
  | { kind: 'toast'; range: WhatsNewRange }
  | { kind: 'window'; range: WhatsNewRange }

export function inRange(version: string, range: WhatsNewRange): boolean {
  if (compareVersions(version, range.to) > 0) return false
  if (range.from !== null) return compareVersions(version, range.from) > 0
  const [line, of] = [parseVersion(version), parseVersion(range.to)]
  return line !== null && of !== null && line[0] === of[0] && line[1] === of[1]
}

/** Highlights of the range, newest release first, in their listed order within a release. */
export function highlightsIn(range: WhatsNewRange, highlights: readonly Highlight[] = HIGHLIGHTS): Highlight[] {
  return highlights
    .filter((highlight) => inRange(highlight.version, range))
    .sort((a, b) => compareVersions(b.version, a.version))
}

/**
 * What an account sees the first time it opens this version of Sillage. `installed` is the
 * server's version: a hot-deployed web build changes nothing, and a `git describe` build counts as
 * the release it sits on.
 */
export function planWhatsNew({
  installed,
  state,
  touring,
  highlights = HIGHLIGHTS,
}: {
  installed: string
  state: WhatsNewState
  /** The first-run tour or the interface tour is due. */
  touring: boolean
  highlights?: readonly Highlight[]
}): WhatsNewPlan {
  const to = releaseVersion(installed)
  if (!to) return { kind: 'none' }
  const seen = state.lastSeenVersion
  if (seen !== null && compareVersions(to, seen) <= 0) return { kind: 'none' }
  // A new account starts with the tour, not with news of a release it never lived without.
  if (touring) return seen === null ? { kind: 'record', version: to } : { kind: 'wait' }
  if (!state.showAfterUpdate) return { kind: 'record', version: to }
  const range = { from: seen, to }
  if (highlightsIn(range, highlights).length > 0) return { kind: 'window', range }
  const [major, minor, patch] = parseVersion(to)!
  const base = seen === null ? null : parseVersion(seen)!
  const patchOnly = base === null ? patch > 0 : base[0] === major && base[1] === minor
  return patchOnly ? { kind: 'toast', range } : { kind: 'window', range }
}

// The window is opened by the plan, the toast's “See the notes” and Settings › Release notes:
// one request at a time, held outside React so any of them can open it.
let request: WhatsNewRange | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function openWhatsNew(range: WhatsNewRange): void {
  request = range
  emit()
}

export function closeWhatsNew(): void {
  request = null
  emit()
}

export function useWhatsNewRequest(): WhatsNewRange | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => request,
    () => null,
  )
}

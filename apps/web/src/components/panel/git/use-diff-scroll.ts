import { useCallback, useEffect, useRef, useState } from 'react'
import type { GitArea, GitChangeKind } from '@sillage/protocol'

export interface ScrolledFile {
  /** A file may be there twice: what goes in the commit, and what stays out of it. */
  id: string
  /** Which of the two, for what is not committed yet. */
  area?: GitArea
  path: string
  oldPath?: string | null
  kind: GitChangeKind
  added?: number | null
  removed?: number | null
}

/** Rows not read yet keep about their place: a line is 20 px, with a few around those that changed. */
export const heightOf = ({ added, removed }: ScrolledFile) => 16 + 20 * Math.min(60, (added ?? 0) + (removed ?? 0) + 6)

/** A file is the one being read once its head has come to the top, or nearly. */
const READING_PX = 40

/**
 * Many files in one scroll: which one is being read, and how to go to another. The list of them marks
 * the first and asks for the second; `DiffScroll` draws them.
 */
export function useDiffScroll(ids: readonly string[]) {
  const pane = useRef<HTMLDivElement>(null)
  const [reading, setReading] = useState<string | null>(null)
  /** Asked for, and not left since: what loads above it does not push it away. */
  const goal = useRef<string | null>(null)

  const sections = () => [...(pane.current?.querySelectorAll<HTMLElement>('[data-diff-file]') ?? [])]
  const align = useCallback(() => {
    const node = pane.current
    const section = goal.current === null ? null : node?.querySelector<HTMLElement>(`[data-diff-file="${CSS.escape(goal.current)}"]`)
    if (node && section) node.scrollTop = section.offsetTop
  }, [])
  const show = useCallback((id: string) => {
    goal.current = id
    setReading(id)
    align()
  }, [align])

  const follow = () => {
    const node = pane.current
    if (!node || goal.current !== null) return
    const all = sections()
    // At the very end, a short last file never comes to the top.
    const end = node.scrollTop > 0 && node.scrollTop + node.clientHeight >= node.scrollHeight - 2
    if (end && all.some((section) => section.dataset.diffFile === reading && section.offsetTop > node.scrollTop)) return
    const at = all.findLast((section) => section.offsetTop <= node.scrollTop + READING_PX)
    if (at) setReading(at.dataset.diffFile ?? null)
  }

  useEffect(() => {
    const node = pane.current
    if (!node) return
    // The reader took over: from here the place is what the wheel, the finger or the keys make of it.
    const leave = () => { goal.current = null }
    const events = ['wheel', 'pointerdown', 'touchmove', 'keydown'] as const
    for (const name of events) node.addEventListener(name, leave, { passive: true })
    const watch = new ResizeObserver(align)
    if (node.firstElementChild) watch.observe(node.firstElementChild)
    return () => {
      for (const name of events) node.removeEventListener(name, leave)
      watch.disconnect()
    }
  }, [align])

  // Committed, discarded or filtered out, the one that was read leaves its place to the first.
  return { pane, reading: reading !== null && ids.includes(reading) ? reading : ids[0] ?? null, show, follow }
}

export type DiffScrolling = ReturnType<typeof useDiffScroll>

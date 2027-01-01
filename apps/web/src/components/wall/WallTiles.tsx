import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useRovingFocus } from '../../lib/roving-focus'
import { usePhoneLayout } from '../../lib/viewport'
import { tileSpan } from '../../lib/wall-layout'
import type { Wall } from './use-wall'
import { WallTile } from './WallTile'

/**
 * Leaves the same height under the state of every card of a line, that of its tallest information:
 * their states then stand on one line, whatever each has to say. Read from the information itself,
 * which this never sizes.
 */
function levelFeet(grid: HTMLElement): () => void {
  const infos = [...grid.querySelectorAll<HTMLElement>('.wall-tile-info')]
  const level = () => {
    const lines = new Map<number, { tile: HTMLElement; height: number }[]>()
    for (const info of infos) {
      const tile = info.closest<HTMLElement>('.wall-tile')!
      const line = lines.get(tile.offsetTop)
      const one = { tile, height: info.offsetHeight }
      if (line) line.push(one)
      else lines.set(tile.offsetTop, [one])
    }
    for (const line of lines.values()) {
      const tallest = Math.max(...line.map((one) => one.height))
      for (const { tile, height } of line) tile.style.paddingBottom = tallest === height ? '' : `${tallest - height}px`
    }
  }
  level()
  const sizes = new ResizeObserver(level)
  for (const info of infos) sizes.observe(info)
  return () => sizes.disconnect()
}

/** What the keyboard goes to on the wall: its cards, and the answers of a decision one of them holds. */
const CARDS = { axis: 'space', items: '.wall-tile-title, .wall-tile-decision button' } as const

/** The cards of the wall, each at its place. */
export function WallTiles({ wall, gap }: { wall: Wall; gap: number }) {
  const { view, placed, layout, windows } = wall
  const phone = usePhoneLayout()
  const away = useMemo(() => new Set(wall.away), [wall.away])
  const grid = useRef<HTMLDivElement | null>(null)
  const rove = useRovingFocus<HTMLDivElement>(CARDS)
  const ref = useCallback((node: HTMLDivElement | null) => {
    grid.current = node
    return phone ? undefined : rove(node)
  }, [phone, rove])
  // At each render: cards come, go and change lines.
  useLayoutEffect(() => phone || !grid.current ? undefined : levelFeet(grid.current))
  return (
    <div ref={ref} className="wall-grid" data-alone={placed.length === 1 || undefined} style={{ gridTemplateColumns: `repeat(${layout.tracks}, minmax(0, 1fr))`, gridAutoRows: `${layout.rowHeight}px`, gap }}>
      {placed.map((id, index) => {
        const conversation = wall.conversations.get(id)
        const facts = wall.factsById.get(id)
        if (!conversation || !facts) return null
        return (
          <WallTile key={id} conversation={conversation} facts={facts} index={index} span={tileSpan(layout, index)}
            project={!('remote' in conversation) && conversation.projectId ? wall.projects.get(conversation.projectId) ?? null : null}
            decision={wall.decisions.get(id) ?? null} run={wall.waitingRuns.get(id) ?? null}
            covered={wall.covered || wall.asleep} opened={windows.some((one) => one.id === id && one.phase !== 'left')} away={away.has(id)} pinned={view?.pinned.includes(id) ?? false}
            onOpen={wall.openSession} onPin={view ? wall.togglePin : undefined} onDismiss={wall.dismissTile} />
        )
      })}
    </div>
  )
}

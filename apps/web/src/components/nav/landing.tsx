import { DragOverlay, type Collision, type CollisionDetection, type DndContextProps } from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useDragSaid } from '../../lib/drag-said'
import { useDragSensors } from '../../lib/drag-sensors'
import { swallowNextClick } from '../../lib/long-press'

/**
 * A line of the navigation on its way to another place: the list holds still under it, a copy follows
 * the pointer and a stroke says where it lands. Rows that make way for it, as sortable lists do, would
 * move sixty sessions about for one.
 */

/** Beside a line, or `into` the group that a heading stands for: at its head. */
export interface Landing { id: string; side: 'before' | 'after' | 'into' }

/** The line under the pointer, else the nearest: past its middle, what is dragged goes after it. */
const underPointer: CollisionDetection = ({ droppableContainers, droppableRects, pointerCoordinates }) => {
  if (!pointerCoordinates) return []
  const { y } = pointerCoordinates
  let nearest: { away: number; collision: Collision } | null = null
  for (const { id, data } of droppableContainers) {
    const box = droppableRects.get(id)
    if (!box) continue
    const away = Math.max(box.top - y, y - box.bottom, 0)
    if (nearest && away >= nearest.away) continue
    nearest = { away, collision: { id, data: { side: data.current?.into ? 'into' : y < box.top + box.height / 2 ? 'before' : 'after' } } }
  }
  return nearest ? [nearest.collision] : []
}

const landingOf = (collisions: Collision[] | null): Landing | null => {
  const [first] = collisions ?? []
  return first ? { id: String(first.id), side: first.data?.side as Landing['side'] } : null
}

/** `would` says whether something would move: nothing is shown nor done otherwise. */
export function useLanding({ would, land, name, position }: {
  would: (id: string, at: Landing) => boolean
  land: (id: string, at: Landing) => void
  /** What a line is called, and its place among the others from 1, for a screen reader. */
  name: (id: string) => string
  position: (id: string) => number
}) {
  const accessibility = useDragSaid({ name: (id) => name(String(id)), position: (id) => position(String(id)) })
  const sensors = useDragSensors()
  const [dragged, setDragged] = useState<string | null>(null)
  const [landing, setLanding] = useState<Landing | null>(null)
  const read = (id: string, collisions: Collision[] | null) => {
    const at = landingOf(collisions)
    return at && would(id, at) ? at : null
  }
  const end = () => {
    // The button comes up over the line, which takes it for a click and would open it.
    swallowNextClick()
    setDragged(null)
    setLanding(null)
  }
  const context: DndContextProps = {
    sensors,
    collisionDetection: underPointer,
    modifiers: [restrictToVerticalAxis],
    accessibility,
    onDragStart: ({ active }) => setDragged(String(active.id)),
    onDragMove: ({ active, collisions }) => {
      const at = read(String(active.id), collisions)
      setLanding((was) => was?.id === at?.id && was?.side === at?.side ? was : at)
    },
    onDragEnd: ({ active, collisions }) => {
      const at = read(String(active.id), collisions)
      end()
      if (at) land(String(active.id), at)
    },
    onDragCancel: end,
  }
  return { dragged, landing, context }
}

/** What the lines of a list read of the one being dragged. They say which receives it with `data-land`. */
export const LandingContext = createContext<{ dragged: string | null; landing: Landing | null }>({ dragged: null, landing: null })

/** The copy under the pointer, and the stroke over it. Out of the column, whose edges would cut both. */
export function Carried({ children }: { children: ReactNode }) {
  const { dragged, landing } = useContext(LandingContext)
  return createPortal(<>
    <DragOverlay dropAnimation={null}>{children}</DragOverlay>
    {dragged && landing && landing.side !== 'into' ? <Stroke landing={landing} /> : null}
  </>, document.body)
}

/** In the gap between two lines, whose list may be scrolling under the pointer meanwhile. */
function Stroke({ landing }: { landing: Landing }) {
  const stroke = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    let frame = 0
    const follow = () => {
      const line = document.querySelector('[data-land]')
      if (line && stroke.current) {
        const { left, top, bottom, width } = line.getBoundingClientRect()
        Object.assign(stroke.current.style, { left: `${left}px`, top: `${landing.side === 'before' ? top - 2 : bottom}px`, width: `${width}px` })
      }
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [landing])
  return <span ref={stroke} aria-hidden="true" className="nav-stroke" />
}

/**
 * `order` once `id` has landed, and the group it is then in: null when it stays where it was. `groupOf`
 * knows the lines and the headings alike.
 */
export function orderAfter<G>(order: readonly string[], groupOf: (id: string) => G, id: string, at: Landing): { order: string[]; group: G } | null {
  if (at.id === id) return null
  const group = groupOf(at.id)
  const rest = order.filter((entry) => entry !== id)
  const beside = at.side === 'into' ? rest.findIndex((entry) => groupOf(entry) === group) : rest.indexOf(at.id)
  const next = rest.toSpliced(beside === -1 ? rest.length : at.side === 'after' ? beside + 1 : beside, 0, id)
  return group === groupOf(id) && next.every((entry, index) => entry === order[index]) ? null : { order: next, group }
}

/** Where one step up or down lands, among the lines of its own group; null at the end of them. */
export function landingBeside(order: readonly string[], groupOf: (id: string) => unknown, id: string, step: -1 | 1): Landing | null {
  const group = order.filter((entry) => groupOf(entry) === groupOf(id))
  const next = group[group.indexOf(id) + step]
  return next === undefined ? null : { id: next, side: step === 1 ? 'after' : 'before' }
}

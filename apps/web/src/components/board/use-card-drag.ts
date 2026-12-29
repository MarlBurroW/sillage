import { defaultDropAnimationSideEffects, type DragEndEvent, type DragMoveEvent, type DragStartEvent, type DropAnimation } from '@dnd-kit/core'
import { getEventCoordinates } from '@dnd-kit/utilities'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import type { CardColumn } from '@sillage/protocol'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { pushToast } from '../../lib/toasts'
import { useMediaQuery } from '../../lib/viewport'
import { arrivesBefore, carryCard, changedColumns, columnOf, moveOf, putCard, standIn, standingOf, type Layout, type Standing } from './board-layout'
import { columnLabel } from './columns'
import type { Board } from './use-board'

/** Where a held card would go: before another one, or at the end of the lane. */
export interface CardPlace { column: CardColumn; before: string | null }

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const LANDING: DropAnimation = {
  duration: 160,
  easing: EASE,
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0' } }, className: { dragOverlay: 'board-landing' } }),
}
const SAID_MS = 5000

const TILE = '[data-card-tile]'
const inSight = (box: DOMRect) => box.bottom > 0 && box.top < window.innerHeight

/** The other cards glide to their new place: a board that jumps does not say what moved. */
function glide(board: HTMLElement | null, still: boolean, change: () => void, but?: string): void {
  if (!board || still) return flushSync(change)
  const was = new Map([...board.querySelectorAll<HTMLElement>(TILE)].map((tile) => [tile.dataset.cardTile!, tile.getBoundingClientRect()]))
  flushSync(change)
  for (const tile of board.querySelectorAll<HTMLElement>(TILE)) {
    const from = was.get(tile.dataset.cardTile!)
    if (!from || tile.dataset.cardTile === but) continue
    const to = tile.getBoundingClientRect()
    if ((from.left === to.left && from.top === to.top) || (!inSight(from) && !inSight(to))) continue
    tile.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: 'none' }], { duration: 200, easing: EASE })
  }
}

/**
 * How a card changes place on the board: held by the mouse or a finger, or carried with the keyboard
 * (Space takes it and puts it down, the arrows carry it, Escape brings it back). Both end the same way,
 * and both say where the card is.
 */
export function useCardDrag({ board, lanes, folded, unfold }: {
  board: Pick<Board, 'cards' | 'byId' | 'settled' | 'order' | 'reorder' | 'filtering' | 'moveCard'>
  /** The lanes on the screen, folded ones included. */
  lanes: readonly CardColumn[]
  folded: (column: CardColumn) => boolean
  unfold: (column: CardColumn) => void
}) {
  const t = useTranslate()
  const { cards, byId, settled, order, reorder, filtering } = board
  const still = useMediaQuery('(prefers-reduced-motion: reduce)')
  const surface = useRef<HTMLDivElement | null>(null)
  /** The card under the pointer. One that may not move is held without going anywhere. */
  const [held, setHeld] = useState<{ id: string; refused: boolean } | null>(null)
  const [place, setPlace] = useState<CardPlace | null>(null)
  /**
   * The card in the hands of the keyboard, where it stands, and the lanes it opened on its way. Its
   * place alone: the rest of the board goes on under it, and dropping it writes what is there then.
   */
  const [taken, setTaken] = useState<{ id: string; at: Standing; opened: readonly CardColumn[] } | null>(null)
  // Deleted meanwhile, nothing is held any more.
  const carried = taken && byId.has(taken.id) ? taken : null
  /** The order just left, until the cards carry it: the card would flash back where it came from. */
  const [dropped, setDropped] = useState<Layout | null>(null)
  useEffect(() => setDropped(null), [cards])
  const [said, say] = useState('')

  const layout = useMemo(() => (carried ? standIn(settled, carried.id, carried.at) : dropped ?? settled), [carried, dropped, settled])
  const number = (id: string) => byId.get(id)?.number ?? 0
  const standing = (at: Layout, id: string) => {
    const column = columnOf(at, id)!
    return t('board.carry.at', { column: columnLabel(column), place: at.get(column)!.indexOf(id) + 1, count: at.get(column)!.length })
  }
  const refuse = () => pushToast({ kind: 'said', about: 'board-drag', text: t('board.carry.filtered') }, { ttlMs: SAID_MS })

  /** Writes a move. In an order by arrival only the lane counts: the order set by hand is left as it was. */
  const leave = (id: string, at: Standing): CardColumn | null => {
    const card = byId.get(id)
    const next = standIn(settled, id, at)
    if (!card || changedColumns(settled, next).length === 0 || (order !== 'manual' && at.column === card.column)) return null
    setDropped(next)
    if (order === 'manual') reorder.mutate(moveOf(id, at))
    else board.moveCard(card, at.column)
    return at.column
  }

  /** To the card where it is now, or to the folded lane that took it in. */
  const focusTile = (id: string, column: CardColumn, ring: boolean) => {
    const find = (selector: string) => surface.current?.querySelector<HTMLElement>(selector)
    giveFocus(find(`[data-card-open="${id}"]`) ?? find(`button[data-lane="${column}"]`), { ring, still: !ring })
  }

  // Under the pointer
  const onDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id)
    document.documentElement.classList.add('board-carrying')
    setHeld({ id, refused: filtering })
    if (filtering) refuse()
  }
  useEffect(() => () => document.documentElement.classList.remove('board-carrying'), [])
  const onDragMove = ({ active, activatorEvent, over }: DragMoveEvent) => {
    const column = over ? String(over.id) as CardColumn : null
    const { initial, translated } = active.rect.current
    const from = getEventCoordinates(activatorEvent)
    if (!column || !initial || !translated || !from || held?.refused) return setPlace(null)
    let before: string | null = null
    if (order === 'manual' && !folded(column)) {
      const y = translated.top + from.y - initial.top
      const tiles = surface.current?.querySelectorAll<HTMLElement>(`[data-lane="${column}"] [data-card-open]`) ?? []
      before = [...tiles].find((tile) => {
        const box = tile.getBoundingClientRect()
        return tile.dataset.cardOpen !== active.id && y < box.top + box.height / 2
      })?.dataset.cardOpen ?? null
    }
    setPlace((now) => (now?.column === column && now.before === before ? now : { column, before }))
  }
  const letGo = () => {
    document.documentElement.classList.remove('board-carrying')
    setHeld(null)
    setPlace(null)
  }
  const onDragEnd = ({ active }: DragEndEvent) => {
    const id = String(active.id)
    if (!place || held?.refused) return letGo()
    const at = standingOf(putCard(settled, id, place.column, order === 'manual' ? place.before : arrivesBefore(settled, place.column, order)), id)!
    glide(surface.current, still, () => {
      letGo()
      const column = leave(id, at)
      if (column) say(t('board.carry.left', { number: number(id), column: columnLabel(column) }))
    }, String(number(id)))
    // Its tile is another one in the other lane: the focus the press gave it would go to its former neighbour.
    focusTile(id, place.column, false)
  }

  // In the hands of the keyboard
  const take = (id: string) => {
    if (filtering) return refuse()
    const at = standingOf(settled, id)
    if (!at) return
    setTaken({ id, at, opened: [] })
    say(t('board.carry.taken', { number: number(id), at: standing(settled, id) }))
  }
  const putDown = useRef<(keep: boolean, focus?: boolean) => void>(() => {})
  putDown.current = (keep, focus = true) => {
    if (!carried) return
    const { id, at, opened } = carried
    const column = keep ? at.column : columnOf(settled, id)!
    glide(surface.current, still, () => {
      setTaken(null)
      if (keep && leave(id, at) && opened.includes(column)) unfold(column)
      say(keep ? t('board.carry.left', { number: number(id), column: columnLabel(column) }) : t('board.carry.back'))
    })
    if (focus) focusTile(id, column, true)
  }
  // Going on to something else puts it down where it stands.
  const carrying = carried !== null
  useEffect(() => {
    if (!carrying) return
    const elsewhere = () => putDown.current(true, false)
    window.addEventListener('pointerdown', elsewhere, true)
    return () => window.removeEventListener('pointerdown', elsewhere, true)
  }, [carrying])

  /** On the way down, before the arrows of the board and the click a button makes of Space. */
  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>) => {
    const on = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-card-open]') : null
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const ours = () => { event.preventDefault(); event.stopPropagation() }
    if (!carried) {
      if (event.key !== ' ' || event.shiftKey || event.repeat || !on || on.hasAttribute('aria-pressed')) return
      ours()
      return take(on.dataset.cardOpen!)
    }
    if (event.key === 'Tab') return putDown.current(true)
    ours()
    if (event.key === 'Escape') return putDown.current(false)
    if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) return putDown.current(true)
    const next = carryCard(layout, carried.id, event.key, { lanes, order })
    if (!next) return
    const at = standingOf(next, carried.id)!
    glide(surface.current, still, () => setTaken({ id: carried.id, at, opened: folded(at.column) ? [...new Set([...carried.opened, at.column])] : carried.opened }))
    focusTile(carried.id, at.column, true)
    say(standing(next, carried.id))
  }
  /** Firefox clicks a button when Space comes up, whatever became of the key on its way down. */
  const onKeyUpCapture = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === ' ' && event.target instanceof Element && event.target.closest('[data-card-open]:not([aria-pressed])')) event.preventDefault()
  }

  return {
    surface: useCallback((node: HTMLDivElement | null) => { surface.current = node }, []),
    layout,
    held: held && !held.refused ? byId.get(held.id) ?? null : null,
    lifted: carried?.id ?? null,
    opened: carried?.opened ?? [],
    /** Not in the lane it is in already, when the order there is not the reader's to change. */
    place: place && (order === 'manual' || (held && place.column !== byId.get(held.id)?.column)) ? place : null,
    landing: still ? null : LANDING,
    said,
    dnd: { onDragStart, onDragMove, onDragOver: onDragMove, onDragEnd, onDragCancel: letGo },
    keys: { onKeyDownCapture, onKeyUpCapture },
  }
}

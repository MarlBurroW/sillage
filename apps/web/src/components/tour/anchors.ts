import type { InterfaceLandmark } from '@sillage/protocol'

/**
 * The parts of the interface the welcome agent can point at (`show_interface`), each marked where
 * it is rendered by `tourAnchor(id)`, a name kept from the interface tour these anchors first
 * served. `apps/server/test/interface-anchors.test.ts` checks the link both ways in CI: an anchor
 * left without its element fails there, as does an element marked with an unknown anchor.
 *
 * When the interface moves, keep the anchor on whatever now plays the role. On a phone the rail and
 * the column live in the drawer, where the menu button stands for them.
 */
export const TOUR_ANCHORS = ['menu', 'rail', 'column', 'composer', 'panel', 'palette'] as const

export type TourAnchor = (typeof TOUR_ANCHORS)[number]

/** Spread on the element an anchor names. */
export function tourAnchor(id: TourAnchor): { 'data-tour': TourAnchor } {
  return { 'data-tour': id }
}

/** What each landmark of `show_interface` points at, the first anchor on screen winning. */
export const LANDMARK_ANCHORS: Record<InterfaceLandmark, readonly TourAnchor[]> = {
  rail: ['rail', 'menu'],
  column: ['column', 'menu'],
  composer: ['composer'],
  panel: ['panel'],
  palette: ['palette'],
  menu: ['menu'],
}

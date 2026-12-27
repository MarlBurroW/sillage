import type { ComponentProps, RefObject } from 'react'
import { ConversationMinimap } from '../../components/chat/ConversationMinimap'
import type { ThreadScroll } from '../../lib/use-thread-scroll'
import { useVisibleTurns } from './use-turn-navigation'

/** The turn rail, following the reader by itself: it changes with the scroll, the page does not. */
export function ThreadMinimap({ thread, turnAnchors, ...rail }: Omit<ComponentProps<typeof ConversationMinimap>, 'visibleIds'> & {
  thread: ThreadScroll
  turnAnchors: RefObject<Map<string, HTMLElement>>
}) {
  return <ConversationMinimap {...rail} visibleIds={useVisibleTurns(thread, rail.turns, turnAnchors)} />
}

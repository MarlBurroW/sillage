import { useEffect, useRef, type RefObject } from 'react'
import { useThreadEvent, type ThreadScroll } from '../../lib/use-thread-scroll'

/** A finger that moves the text on by this much is reading it, */
const READING_PX = 24
/** and one that comes back by this much wants something else. */
const BACK_PX = 8

/**
 * On a phone, the bars yield to someone reading on: the header keeps the clock alone and the session
 * line goes, until the finger turns back, the end comes near or something asks for them. They are
 * only moved out of sight (`data-reading`, styles/phone-conversation.css): the thread keeps clear of
 * them all the same, so that nothing in it moves, and a screen reader still finds them.
 *
 * `held` keeps them there: a request that waits, a break to know about, a panel over the field.
 */
export function useReadingBars(thread: ThreadScroll, scroller: RefObject<HTMLElement | null>, conversationId: string | undefined, held: boolean): void {
  const reading = useRef(false)
  /** The furthest point of the present way: how much the finger goes against it is measured from there. */
  const turn = useRef(0)
  const last = useRef(0)
  const yieldBars = (next: boolean) => {
    if (reading.current === next) return
    reading.current = next
    scroller.current?.closest('[data-screen]')?.toggleAttribute('data-reading', next)
  }

  useThreadEvent(thread, 'move', () => {
    const { position, swiped, view } = thread
    // Taken somewhere by a button, a search, a link: the page is found whole there.
    const taken = !swiped && Math.abs(position - last.current) > 1
    last.current = position
    if (held || taken || !swiped || !view.away) {
      turn.current = position
      if (held || taken || !view.away) yieldBars(false)
      return
    }
    turn.current = reading.current ? Math.max(turn.current, position) : Math.min(turn.current, position)
    if (reading.current ? position > turn.current - BACK_PX : position < turn.current + READING_PX) return
    turn.current = position
    yieldBars(!reading.current)
  })

  useEffect(() => {
    yieldBars(false)
    // A field, a key, a sheet or the panel. Not the press of a button, which must stay under the finger.
    const onFocus = ({ target }: FocusEvent) => {
      const beside = !(target as Element).closest('[data-screen]')?.contains(scroller.current)
      if (beside || (target as Element).matches(':focus-visible')) yieldBars(false)
    }
    document.addEventListener('focusin', onFocus)
    return () => {
      yieldBars(false)
      document.removeEventListener('focusin', onFocus)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `yieldBars` reads refs alone
  }, [conversationId, held])
}

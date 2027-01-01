import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { focusComposer } from '../../lib/composer-focus'
import { answers } from '../../lib/shortcuts'
import type { ThreadScroll } from '../../lib/use-thread-scroll'
import { usePhoneLayout } from '../../lib/viewport'
import { clearBars } from './ThreadDock'
import type { ConversationDialogState } from './use-conversation-dialogs'
import { messageInView } from './use-thread-positioning'

/** One search shortcut and reading position for any conversation displayed in this tab. */
export function useThreadSearch({
  page, scroller, thread, growWindowTo, dialogs: { findOpen, setFindOpen },
}: {
  page: RefObject<HTMLElement | null>
  scroller: RefObject<HTMLElement | null>
  thread: ThreadScroll
  growWindowTo: (seq: number) => boolean
  dialogs: Pick<ConversationDialogState, 'findOpen' | 'setFindOpen'>
}) {
  const phone = usePhoneLayout()
  /** The message being read as the search closes, and its place on the screen. */
  const found = useRef<{ element: Element; top: number } | null>(null)
  const closeSearch = () => {
    const read = messageInView(thread)
    // The search had every row mounted: those above the message found leave, not that one.
    if (read) growWindowTo(read.seq)
    found.current = read && { element: read.element, top: read.element.getBoundingClientRect().top }
    // Before its field goes, and the focus with it.
    if (!phone) focusComposer(page.current)
    setFindOpen(false)
  }
  const searching = useRef({ findOpen, closeSearch })
  searching.current = { findOpen, closeSearch }
  /** The key of the bar, which is memoized: the same function whatever is open. */
  const toggleSearch = useCallback(() => {
    if (searching.current.findOpen) searching.current.closeSearch()
    else setFindOpen(true)
  }, [setFindOpen])
  // The header and the composer come back: the lines being read stay where they were between them.
  useLayoutEffect(() => {
    const read = found.current
    found.current = null
    const box = scroller.current
    if (findOpen || !box || !read?.element.isConnected) return
    clearBars(box)
    thread.toScreen(read.element, read.top)
  }, [findOpen, scroller, thread])

  /**
   * Thread search takes over the browser's search shortcut.
   *
   * Expected app behavior: native search cannot count or navigate occurrences within an
   * independently scrolling container. Browser search remains accessible through its menu.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!answers(event, 'find')) return

      // Within the panel, the editor should search its file: without this division,
      // the shortcut opened both searches simultaneously.
      // Use `data-panel`, not translated `aria-label`: changing language must not
      // break detection.
      const target = event.target
      if (target instanceof Element && target.closest('[data-panel="workspace"]')) return

      event.preventDefault()
      setFindOpen(true)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setFindOpen])

  return { closeSearch, toggleSearch }
}

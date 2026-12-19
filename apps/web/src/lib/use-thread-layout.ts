import { useLayoutEffect, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/** Closer than this, the scroller is at its very end: positions are fractional, heights are not. */
export const AT_END_PX = 2

/**
 * Whether the reader scrolled up from a known position. Content that shrinks also lowers
 * `scrollTop`, but the browser then leaves it at the very end.
 */
export function movedUpFrom(node: HTMLElement, top: number): boolean {
  return node.scrollTop < top - 1 && node.scrollHeight - node.clientHeight - node.scrollTop >= AT_END_PX
}

/**
 * What a scroll event says about following the end: true or false when it changes, null when it
 * says nothing. `lastTop` is the last known position, kept up to date here and by every jump to
 * the end.
 *
 * The very end takes precedence: it also applies when content shrinks and the browser clamps
 * `scrollTop`, moving the position upwards without user scrolling. Anywhere else, moving up
 * detaches at once, even close to the end: still following there pulled the thread back on every
 * live event, against a gesture too slow to leave the zone in between.
 *
 * One-pixel tolerance: mobile scrolling is fractional, and rounding noise during downward momentum
 * would otherwise look like upward movement. The reference stays put within it, so that a very
 * slow gesture still adds up.
 */
export function followAfterScroll(node: HTMLElement, lastTop: RefObject<number>, zone: number): boolean | null {
  const top = node.scrollTop
  const move = top - lastTop.current
  const distance = node.scrollHeight - top - node.clientHeight
  if (Math.abs(move) > 1 || distance < AT_END_PX) lastTop.current = top
  if (distance < AT_END_PX) return true
  if (move < -1) return false
  return move > 1 && distance < zone ? true : null
}

/**
 * Applies what `followAfterScroll` said, `following` being the state as last rendered.
 *
 * Leaving the end is rendered within the scroll event itself. `lastTop` already holds the reader's
 * new position, and whatever still follows until the next render compares with it, sees no
 * gesture and pulls the reader back down: on a busy machine, the ResizeObserver of a live update
 * committed between the notch and its scroll event. Only the change is flushed, not every notch.
 */
export function applyFollow(follow: boolean | null, following: boolean, setFollowing: (follow: boolean) => void): void {
  if (follow === false && following) flushSync(() => setFollowing(false))
  else if (follow !== null) setFollowing(follow)
}

/**
 * Les variations tardives (repli, image, coloration) gardent le contenu lu au même endroit.
 * On observe le contenu plutôt que le viewport, dont les dimensions ne changent pas au repli.
 */
export function useThreadLayout(scroller: RefObject<HTMLElement | null>, follow: boolean, lastTop: RefObject<number>, enabled = true) {
  useLayoutEffect(() => {
    const node = scroller.current
    const content = node?.firstElementChild
    if (!node || !content || !enabled) return
    let anchors: { element: HTMLElement; offset: number }[] = []
    let capturedHeight = node.scrollHeight
    let capturedTop = node.scrollTop
    // This hook is the only one to keep the place: the browser's own anchoring would move the
    // thread too, and its scroll events could not be told from the reader's.
    node.style.overflowAnchor = 'none'
    const capture = () => {
      capturedHeight = node.scrollHeight
      capturedTop = node.scrollTop
      const bounds = node.getBoundingClientRect()
      anchors = Array.from(node.querySelectorAll<HTMLElement>('[data-seq], [data-tool-id], [data-tool-sequence][data-folded="true"]'))
        .map((element) => ({ element, offset: element.getBoundingClientRect().top - bounds.top }))
        .filter(({ element, offset }) => element.getBoundingClientRect().bottom > bounds.top && offset < node.clientHeight)
        .slice(0, 4)
    }
    const restore = () => {
      if (follow) {
        // A gesture made since the last capture wins; its scroll event ends the following.
        if (!movedUpFrom(node, lastTop.current)) {
          node.scrollTop = node.scrollHeight - node.clientHeight
          lastTop.current = node.scrollTop
        }
      } else {
        const anchor = anchors.find(({ element }) => element.isConnected && element.getClientRects().length > 0)
        if (anchor) {
          const delta = anchor.element.getBoundingClientRect().top - node.getBoundingClientRect().top - anchor.offset
          if (Math.abs(delta) > 0.5) node.scrollTop += delta
        }
      }
      capture()
    }
    capture()
    const observer = new ResizeObserver(restore)
    observer.observe(content)
    // A scroll event may come after the height changed but before ResizeObserver. Keep the
    // anchors measured before the change, shifted by what the reader scrolled: ignoring the
    // gesture would cancel it at the correction. A clamp at the very end is not a gesture.
    const onScroll = () => {
      if (node.scrollHeight === capturedHeight) { capture(); return }
      if (node.scrollHeight - node.clientHeight - node.scrollTop < AT_END_PX) return
      const moved = node.scrollTop - capturedTop
      capturedTop = node.scrollTop
      anchors = anchors.map(({ element, offset }) => ({ element, offset: offset - moved }))
    }
    node.addEventListener('scroll', onScroll, { passive: true })
    return () => { observer.disconnect(); node.removeEventListener('scroll', onScroll) }
  }, [scroller, follow, lastTop, enabled])
}

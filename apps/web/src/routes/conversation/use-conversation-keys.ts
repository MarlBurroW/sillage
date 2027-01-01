import { useCallback, useEffect, type RefObject } from 'react'
import { giveFocus } from '../../lib/focus-ring'
import { modPressed, ownsKeys, typing } from '../../lib/keys'
import { lessMotion } from '../../lib/less-motion'
import { answers, layerOpen, useEscapeTwice, windowOpen } from '../../lib/shortcuts'
import type { ThreadScroll } from '../../lib/use-thread-scroll'

/** The card of the thread that waits for the reader's answer (`RequestCard`). */
const REQUEST = '.sg-request[data-awaiting]'
/** What the keyboard is on once in it: a choice already made, the first one, else the first button that answers. */
const ANSWERS = ['[data-choice][aria-checked=true]', '[data-choice]:not(:disabled)', '.sg-request-body :is(input, textarea, select):not(:disabled)', '.sg-request-actions button:not(:disabled)']

/** Part of the page a key press leaves in view of the one before. */
const OVERLAP_PX = 48

const isComposer = (target: EventTarget | null) => target instanceof Element && target.matches('[data-composer-input]')

/**
 * The keys of an open conversation, but its search: the request that waits, the thread read without
 * leaving the field, the turn stopped. The shell has those that lead elsewhere (ShortcutsHost).
 */
export function useConversationKeys({ enabled, scroller, thread, canStop, onStop }: {
  /** On a larger screen, once the conversation is there. */
  enabled: boolean
  scroller: RefObject<HTMLElement | null>
  thread: ThreadScroll
  /** A turn is open, and the keyboard may stop it: over the wall Escape closes the window. */
  canStop: boolean
  onStop: () => void
}): { again: string | null; goToRequest: () => boolean } {
  const again = useEscapeTwice({ active: enabled && canStop, onStop })

  const goToRequest = useCallback(() => {
    const request = scroller.current?.querySelector<HTMLElement>(REQUEST)
      ?? scroller.current?.querySelector<HTMLElement>('[data-host-request]')
    if (!request) return false
    const answer = ANSWERS.map((selector) => request.querySelector<HTMLElement>(selector)).find(Boolean)
    // Its beginning first, when it is taller than what one sees.
    request.scrollIntoView({ block: request.offsetHeight > thread.boxHeight ? 'start' : 'nearest' })
    return giveFocus(answer ?? request, { ring: true, still: true })
  }, [scroller, thread])

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      if (answers(event, 'goToRequest') && !layerOpen() && !inPanel(event.target) && !inList(event.target)) {
        if (goToRequest()) event.preventDefault()
        return
      }
      const box = scroller.current
      const way = scrolls(event)
      if (!box || !way || ownsKeys(event.target) || windowOpen() || layerOpen() || inPanel(event.target)) return
      // A field keeps the keys that move its caret; the message has nothing to do with a page of itself.
      if (typing(event.target) && !isComposer(event.target)) return
      event.preventDefault()
      if (way === 'start') thread.toTop()
      else if (way === 'end') thread.toEnd()
      else box.scrollBy({
        top: (box.clientHeight - OVERLAP_PX) * (way === 'down' ? 1 : -1),
        // Held down, a glide would start again at each press and go nowhere.
        behavior: event.repeat || lessMotion() ? 'instant' : 'smooth',
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled, scroller, thread, goToRequest])

  return { again, goToRequest }
}

const inPanel = (target: EventTarget | null) => target instanceof Element && target.closest('[data-panel="workspace"]') !== null
/** A list goes through its lines with the arrows, and so do the keys of a bar and the answers themselves. */
const inList = (target: EventTarget | null) => target instanceof Element && target.closest('[data-nav-column], [data-nav-rail], [data-roving], .sg-request') !== null

function scrolls(event: KeyboardEvent): 'up' | 'down' | 'start' | 'end' | null {
  if (event.altKey || event.shiftKey) return null
  if (!event.metaKey && !event.ctrlKey) return event.key === 'PageUp' ? 'up' : event.key === 'PageDown' ? 'down' : null
  if (!modPressed(event)) return null
  return event.key === 'Home' ? 'start' : event.key === 'End' ? 'end' : null
}

/** Past this, a list one chose the session from is closed and has given the focus back. */
const LAYER_GONE_MS = 40
const LAYER_TRIES = 12

/**
 * Whoever opens a conversation comes to write in it: the caret goes to its field, from a click, a key
 * or the palette. Not on a touch screen, where it would raise the keyboard, nor away from a field one
 * is still typing in, as the filter of the column.
 */
export function useCaretOnOpening(conversationId: string | undefined, page: RefObject<HTMLElement | null>, ready: boolean): void {
  useEffect(() => {
    if (!ready || !conversationId || matchMedia('(pointer: coarse)').matches) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const put = () => {
      if (layerOpen()) {
        if (++tries < LAYER_TRIES) timer = setTimeout(put, LAYER_GONE_MS)
        return
      }
      const field = page.current?.querySelector<HTMLTextAreaElement>('[data-composer-input]:not(:disabled)')
      if (!field || (typing(document.activeElement) && document.activeElement !== field)) return
      field.focus({ preventScroll: true })
      field.setSelectionRange(field.value.length, field.value.length)
    }
    put()
    return () => clearTimeout(timer)
  }, [conversationId, page, ready])
}

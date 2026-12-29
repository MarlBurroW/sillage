import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useMatch } from 'react-router-dom'
import { focusComposer } from './composer-focus'
import { giveFocus, lastGestureWasKey } from './focus-ring'
import { answers, layerOpen, pressed } from './shortcuts'

// A reading mode for this tab, independent of saved appearance and panel preferences.
let enabled = false
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function toggleConcentration(): void {
  enabled = !enabled
  for (const listener of listeners) listener()
}

export function useConcentration(): boolean {
  const active = useSyncExternalStore(subscribe, () => enabled, () => false)
  const conversation = useMatch('/p/:projectId/c/:conversationId')
  const discussion = useMatch('/discussions/:conversationId')
  return active && Boolean(conversation || discussion)
}

const TOGGLE = '[data-concentration-toggle]'
const MORE = '[data-toolbar-more]'
/** The mode has one way out in sight, and Escape once nothing nearer wants it. */
export function useConcentrationEscape(active: boolean): void {
  useEffect(() => {
    if (!active) return
    const leave = (event: KeyboardEvent) => {
      const at = event.target instanceof Element ? event.target : null
      // On the way out itself, the tooltip it has under the keyboard would take the first press.
      if (!(at?.matches(TOGGLE) ? pressed(event, 'stopTurn') : answers(event, 'stopTurn')) || layerOpen()) return
      if (at?.closest('[data-panel="workspace"], [data-nav-column]')) return
      toggleConcentration()
    }
    window.addEventListener('keydown', leave)
    return () => window.removeEventListener('keydown', leave)
  }, [active])
}

/** Past this, a palette it was chosen from has closed. */
const LAYER_GONE_MS = 60

/**
 * The bar of the mode is another bar: the key that was pressed left with the first one, and the focus
 * with it. The keyboard goes on from the same key at its new place, or from « More », which may hold
 * it; a pointer goes back to writing. Whoever was already in the message stays there.
 */
export function useConcentrationFocus(active: boolean): void {
  const was = useRef(active)
  useEffect(() => {
    if (was.current === active) return
    was.current = active
    let frame = 0
    const settle = () => {
      const at = document.activeElement
      if (at && at !== document.body && !at.matches(TOGGLE)) return
      if (!lastGestureWasKey() && focusComposer(document.querySelector('main'))) return
      const seen = (selector: string) => [...document.querySelectorAll<HTMLElement>(`main ${selector}`)].find((node) => node.checkVisibility({ visibilityProperty: true }))
      const more = seen(MORE)
      giveFocus(seen(TOGGLE) ?? more, { still: true })
      // A bar that has just come back takes its keys out of « Plus » once it has measured itself.
      if (document.activeElement === more) frame = requestAnimationFrame(() => { if (document.activeElement === more) giveFocus(seen(TOGGLE), { still: true }) })
    }
    const timer = layerOpen() ? setTimeout(settle, LAYER_GONE_MS) : settle()
    return () => {
      clearTimeout(timer ?? undefined)
      cancelAnimationFrame(frame)
    }
  }, [active])
}

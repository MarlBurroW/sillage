import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useOverlayHistory } from './overlay-history'
import { clearCheckpoint, clearReviewGuide, clearSubAgent, setPanelTab, setPanelTree, showCheckpoint, showReviewGuide, showSubAgent, type PanelTab } from './panel'
import { followTrail, type PanelPlace } from './panel-places'

/** Shows a tab at its list. */
function showPanelRoot(tab: PanelTab): void {
  setPanelTab(tab)
  clearCheckpoint()
  clearReviewGuide()
  clearSubAgent()
  if (tab === 'files') setPanelTree(true, false)
}

function show({ tab, view }: PanelPlace): void {
  if (view === null) showPanelRoot(tab)
  else if (tab === 'agents') showSubAgent(view)
  else if (tab === 'git') {
    const [kind, id] = [view.slice(0, view.indexOf(':')), view.slice(view.indexOf(':') + 1)]
    if (kind === 'guide') showReviewGuide(id)
    else showCheckpoint(id)
  } else {
    setPanelTab(tab)
    if (tab === 'files') setPanelTree(false, false)
  }
}

/** How the place on screen was reached: another one covers, or uncovers, it; a tab just changes. */
export type PanelMove = 'forward' | 'back' | null

/**
 * The way back inside the panel of a phone, for its chevron and for Back alike: `back` is null at the
 * first place, where they close the panel. `choose` is for the strip.
 */
export function usePanelTrail({ active, tab, view, standIn = false }: PanelPlace & { active: boolean }) {
  const [{ trail, move }, setState] = useState<{ trail: PanelPlace[]; move: PanelMove }>({ trail: [], move: null })
  const chosen = useRef(false)

  useLayoutEffect(() => {
    const start = chosen.current
    chosen.current = false
    setState((past) => {
      if (!active) return { trail: [], move: null }
      const trail = followTrail(past.trail, { tab, view, standIn }, start)
      if (trail === past.trail) return past
      const [now, before] = [trail.length, past.trail.length]
      return { trail, move: start || before === 0 || now === before ? null : now > before ? 'forward' : 'back' }
    })
  }, [active, tab, view, standIn])

  const deep = active && trail.length > 1
  const back = useCallback(() => {
    const before = trail.at(-2)
    if (before) show(before)
    // The place before may have one before it: Back then has more to do.
    return trail.length <= 2
  }, [trail])
  useOverlayHistory(deep, back, { ofPage: true })

  const choose = useCallback((next: PanelTab) => {
    // The lit tab again: back to its list, as in any app of the phone.
    if (next === tab) {
      if (view !== null) showPanelRoot(tab)
      return
    }
    chosen.current = true
    setPanelTab(next)
  }, [tab, view])

  return { back: deep ? back : null, choose, move }
}

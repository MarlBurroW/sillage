import { createContext, useContext, useLayoutEffect, type ReactNode, type RefObject } from 'react'
import type { BarKey } from '../ui'

/** What the tool panel gives the bar of each of its tools, on every screen but a phone's. */
export interface PanelFrame {
  /** Full screen, where the page no longer says it: the project and the folder of what is shown. */
  place: string | null
  /** Over or beside the page. Null where there is no choice. */
  over: BarKey | null
  /** In and out of full screen: the bar's, or « Plus » of a tool whose tabs leave no room for it. */
  full: BarKey
  fullscreen: boolean
  /** Loads more of the thread, for the tools that list what it holds; nothing once it is all there. */
  earlier: ReactNode
}

/** Null where a tool stands on its own: on a phone, or on a page made of it. */
export const PanelFrameContext = createContext<PanelFrame | null>(null)

export const usePanelFrame = () => useContext(PanelFrameContext)

/**
 * Tells the page how much of its right side the panel takes: a notification that waits to be closed
 * stands beside it (`.sg-tray`, styles/overlays.css), never on its keys. In full screen there is no
 * beside: it goes under the strip of the tool.
 */
export function usePanelRoom(panel: RefObject<HTMLElement | null>, shown: boolean, fullscreen: boolean): void {
  useLayoutEffect(() => {
    const node = panel.current
    const root = document.documentElement.style
    if (!shown || !node) return
    if (fullscreen) {
      root.setProperty('--sg-panel-strip', 'var(--sg-strip)')
      return () => void root.removeProperty('--sg-panel-strip')
    }
    const say = () => root.setProperty('--sg-panel-over', `${node.offsetWidth}px`)
    say()
    const watch = new ResizeObserver(say)
    watch.observe(node)
    return () => {
      watch.disconnect()
      root.removeProperty('--sg-panel-over')
    }
  }, [panel, shown, fullscreen])
}

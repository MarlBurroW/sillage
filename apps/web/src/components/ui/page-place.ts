import { createContext, useContext } from 'react'

/** What the parts of one page tell each other: its bar, its strip and its body stand side by side (Page.tsx). */
export interface PagePlace {
  /** Under `TABS_LINE_PX`: the bar's tabs take the line of the strip. */
  narrow: boolean
  /** The bar has tabs. */
  tabs: boolean
  setTabs: (tabs: boolean) => void
  /** What the tabs show: the id its body takes, and that of the tab it is shown by. */
  panel: PagePanel | null
  setPanel: (panel: PagePanel | null) => void
  /** At the head of what scrolls: where the strip goes when the tabs take its line. */
  head: HTMLElement | null
  setHead: (node: HTMLElement | null) => void
}

export interface PagePanel { id: string; tab: string | undefined }

/** Null outside a `Page`: the parts then keep to their own place. */
export const PageContext = createContext<PagePlace | null>(null)

export const usePagePlace = () => useContext(PageContext)

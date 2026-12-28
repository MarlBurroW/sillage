import { createContext } from 'react'

/**
 * Where the tabs of a page go: in its bar, which the page's frame mounts (`SettingsLayout`,
 * `PhoneScreen`), rather than on a strip of their own that would stick under it. On a phone that is
 * the bar's second row, elsewhere the bar itself, after the title (`PageBar`, `tabsSlot`). Null
 * where the page has no such frame, the node itself being null until the bar is there.
 */
export const PageTabsContext = createContext<{ node: HTMLElement | null } | null>(null)

/** Around tabs that a larger screen draws in its page's bar: `line` there takes the bar's own look. */
export const InBarContext = createContext(false)

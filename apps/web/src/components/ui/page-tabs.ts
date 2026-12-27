import { createContext } from 'react'

/**
 * Where the tabs of a page go on a phone: the second row of its bar, which the page's frame mounts
 * (`SettingsLayout`), rather than a strip of their own that would stick under it. Null elsewhere,
 * the node itself being null until the bar is there.
 */
export const PageTabsContext = createContext<{ node: HTMLElement | null } | null>(null)

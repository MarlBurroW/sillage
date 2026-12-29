/**
 * HTML mockups in the thread: an agent shows a `.html` file with the Markdown image syntax
 * (`![Button, option A](</…/button-a.html>)`) and the thread renders it live in a sandboxed frame.
 */

const MOCKUP_EXTENSION = /\.html?$/i

/** Whether an image target is a mockup rather than an image. */
export function isMockupPath(path: string): boolean {
  return MOCKUP_EXTENSION.test(path)
}

/** A mockup is one element with invented data; a file this large is a page or a build. */
export const MAX_MOCKUP_BYTES = 2 * 1024 * 1024

/**
 * Hosts a mockup may load scripts, styles, fonts and images from. Agents reach for these by habit
 * (Tailwind above all); anything else is refused, and no host may be fetched from scripts.
 */
export const MOCKUP_CDN_HOSTS = [
  'https://cdn.tailwindcss.com',
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://esm.sh',
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
] as const

/** Height of a frame before its page has said its own, close to a single button's. */
export const MOCKUP_FIRST_HEIGHT = 132

/**
 * Version a frame shows: the copy taken with its message, the file as it is now (no copy: the
 * message is still being written, or the file lives outside the conversation's folders), or none.
 */
export type MockupState = 'frozen' | 'current' | 'missing'

/** Frame to Sillage. The frame has an opaque origin, so receivers check `event.source`. */
export interface MockupSizeMessage {
  type: 'sillage-mockup-size'
  height: number
  /** The page follows the reader's theme: it declares both schemes, or its styles ask for one. */
  themed: boolean
  state: MockupState
}

/**
 * The mouse entered the page, which keeps its height until told the mouse left: an isolated frame
 * may never hear of it (seen with Chromium 151 driven by Playwright).
 */
export interface MockupInsideMessage {
  type: 'sillage-mockup-inside'
}

/** Sillage to frame. */
export interface MockupLeftMessage {
  type: 'sillage-mockup-left'
}

export interface MockupThemeMessage {
  type: 'sillage-mockup-theme'
  scheme: 'light' | 'dark'
}

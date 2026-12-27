import { createContext, useContext, type MouseEvent } from 'react'
import { fromLongPress } from './long-press'

/** A message as its menu needs it: what to copy, and what else can be done with it. */
export interface HeldMessage {
  text: string
  ts: number
  /** The text is the API's summary of what the agent wrote. */
  summarized?: boolean
  onFork?: () => void
}

/** Opens the menu of a message beside `at`: a point under the finger, or the button pressed. */
type OpenMessageMenu = (message: HeldMessage, at: DOMRect) => void

/**
 * Given by a phone's thread (components/phone/MessageMenu.tsx), where the actions of a message wait
 * behind a held finger. Null where they stay under it.
 */
export const MessageMenuContext = createContext<OpenMessageMenu | null>(null)

/** What makes a message answer to a held finger. Nothing where its actions are in sight. */
export function useHeldMessage(message: HeldMessage) {
  const open = useContext(MessageMenuContext)
  if (!open) return null
  return {
    // Held as a whole although it is text (lib/long-press.ts): the menu offers to select it.
    'data-long-press': 'text',
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (event.defaultPrevented || !fromLongPress(event.nativeEvent)) return
      event.preventDefault()
      const box = event.currentTarget.getBoundingClientRect()
      // Beside a short message; under the finger of one that fills the screen.
      open(message, box.height < window.innerHeight * 0.3 ? box : new DOMRect(event.clientX, event.clientY, 0, 0))
    },
  }
}

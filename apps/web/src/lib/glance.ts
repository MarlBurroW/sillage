import { createContext } from 'react'

/**
 * Set where a thread is only glanced at, such as in a wall card: its rows are drawn as in the
 * conversation, without what is too heavy to have many of on screen, the pages of its mockups and the
 * start of a long sequence of calls. Says whether the reader could answer in the conversation itself.
 */
export const GlanceContext = createContext<{ canWrite: boolean } | null>(null)

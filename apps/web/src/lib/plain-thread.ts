import { createContext, useContext } from 'react'

/**
 * A thread that shows what the agent says, not how it works: no reasoning, tool calls, usage, model
 * or effort. The welcome conversation is one (card 285): someone discovering Sillage meets the agent
 * before its machinery, and every other conversation keeps the details.
 */
const PlainThread = createContext(false)

export const PlainThreadProvider = PlainThread.Provider

export function usePlainThread(): boolean {
  return useContext(PlainThread)
}

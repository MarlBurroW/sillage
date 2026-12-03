import { createContext } from 'react'

/**
 * Opens the naming of a new topic in the project column, filing a session in it once named. Rows
 * listed elsewhere (Activity, favourites) have no column to name it in, so they offer only the
 * existing topics.
 */
export const TopicCreationContext = createContext<((conversationId: string) => void) | null>(null)

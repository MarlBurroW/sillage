import { useEffect, useSyncExternalStore } from 'react'
import { queryKeys } from './query-keys'
import { useAnswered } from './use-answered'

/**
 * How many things wait for the person, one number wherever it shows: the rail's Activity entry, the
 * menu button that hides the rail on a phone, and the installed app's icon. The navigation counts
 * it, being always mounted; the server puts the same count on each push, for the icon of a closed
 * app (`notifications/waiting.ts`).
 */

interface Waiting {
  total: number
  /** Conversations among them: a decision or a run counts without being one. */
  sessions: readonly string[]
  /** The conversation on screen. */
  open: string | undefined
}
const NOTHING: Waiting = { total: 0, sessions: [], open: undefined }
let waiting = NOTHING
const listeners = new Set<() => void>()

function setWaiting(next: Waiting): void {
  waiting = next
  for (const listener of listeners) listener()
}

/** What waits beside a conversation, the one on screen unless told: its own request is already in view. */
export function useAwaitingElsewhere(conversationId?: string): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => {
      const own = conversationId ?? waiting.open
      return waiting.total - (own !== undefined && waiting.sessions.includes(own) ? 1 : 0)
    },
    () => 0,
  )
}

type Badging = Partial<Pick<Navigator, 'setAppBadge' | 'clearAppBadge'>>

function setIcon(count: number): void {
  const { setAppBadge, clearAppBadge } = navigator as Badging
  const shown = count > 0 ? setAppBadge?.call(navigator, count) : clearAppBadge?.call(navigator)
  void shown?.catch(() => {})
}

/** Said by the navigation, whose rail shows `total`. */
export function usePublishAwaiting(total: number, sessions: readonly string[], open: string | undefined): void {
  // The lists a launch reads from the device say nothing of what waits: they would take away the
  // number the last push left on the icon.
  const answered = useAnswered(queryKeys.conversations.visible())
  const ids = sessions.join()
  useEffect(() => setWaiting({ total, sessions: ids ? ids.split(',') : [], open }), [total, ids, open])
  useEffect(() => {
    if (!answered) return
    setIcon(total)
    // Pushes moved it while the app was away, even when the count is the same on the way back.
    const back = () => { if (document.visibilityState === 'visible') setIcon(total) }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [answered, total])
  // Signed out: the next account's count is its own.
  useEffect(() => () => {
    setWaiting(NOTHING)
    setIcon(0)
  }, [])
}

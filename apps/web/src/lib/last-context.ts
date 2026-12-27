import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import type { ConversationDto, ProjectDto } from '@sillage/protocol'
import { useCurrentUser } from './session'

const storageKey = (userId: string) => `sillage.lastContext:${userId}`
const personalPattern = /^\/discussions\/([\w-]+)(?:\?[^#]*)?$/
const contextPattern = /^\/p\/([\w-]+)\/(board|sessions|c\/([\w-]+))(?:\?[^#]*)?$/
/** The list of discussions, a page on a phone. */
const DISCUSSIONS = '/discussions'

/** Places one comes back to: a session, a board, a list of sessions. */
const resumable = (path: string) => path === DISCUSSIONS || contextPattern.test(path) || personalPattern.test(path)

/** Old bookmarks must not reopen deleted or newly private projects. */
function accessible(path: string, projects: ProjectDto[], conversations: ConversationDto[]): boolean {
  if (path === DISCUSSIONS) return true
  const personal = personalPattern.exec(path)
  if (personal) return personal[1] === 'new' || conversations.some(entry => entry.projectId === null && entry.id === personal[1])
  const match = contextPattern.exec(path)
  if (!match || !projects.some((project) => project.id === match[1])) return false
  return match[2] === 'board' || match[2] === 'sessions' || match[3] === 'new' || conversations.some(
    (conversation) => conversation.id === match[3] && conversation.projectId === match[1],
  )
}

export function lastContext(userId: string, projects: ProjectDto[], conversations: ConversationDto[]): string | null {
  try {
    const path = localStorage.getItem(storageKey(userId))
    return path && accessible(path, projects, conversations) ? path : null
  } catch {
    return null
  }
}

/**
 * Sends a start at `/` straight to the last context, before the router reads the address: the first
 * screen is then the one left, not an empty home waiting for the lists. Unchecked, since checking
 * needs those lists: a page that no longer exists sends such an entry home, which picks again.
 */
export function resumeLastContext(userId: string): void {
  if (window.location.pathname !== '/' || window.location.search || window.location.hash) return
  try {
    const path = localStorage.getItem(storageKey(userId))
    if (path && resumable(path)) window.history.replaceState({ usr: { resumed: true } }, '', path)
  } catch {
    // Without storage, home decides.
  }
}

/** The conversation an address shows, if it shows one. */
export function conversationOfPath(path: string): string | null {
  const id = contextPattern.exec(path)?.[3] ?? personalPattern.exec(path)?.[1]
  return id && id !== 'new' ? id : null
}

/** Settings and home never replace the work to resume. */
export function useRememberContext(): void {
  const { pathname, search } = useLocation()
  const { data: user } = useCurrentUser()
  useEffect(() => {
    const path = pathname + search
    // Remember on navigation: waiting for lists loses short visits. Check permissions and thread
    // existence on resume.
    if (!user || ['/discussions/memory', '/discussions/files'].includes(pathname) || !resumable(path)) return
    try {
      localStorage.setItem(storageKey(user.id), path)
    } catch {
      // Disabled storage must not prevent navigation.
    }
  }, [pathname, search, user])
}

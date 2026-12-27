import { conversationPath, newConversationPath } from '@sillage/protocol'
import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useProjects } from '../lib/projects'
import { useAllConversations } from '../lib/conversations'
import { useCurrentUser } from '../lib/session'
import { lastContext } from '../lib/last-context'
import { PROJECTS_PATH } from '../lib/back-target'
import { usePhoneLayout } from '../lib/viewport'

export function HomePage() {
  const { data: projects, isPending } = useProjects()
  const { data: conversations, isPending: conversationsPending } = useAllConversations()
  const { data: user } = useCurrentUser()
  const location = useLocation()
  const navigate = useNavigate()

  // A phone starts from its list: a start on the session last open never comes through here (lib/last-context.ts).
  const phone = usePhoneLayout()
  const target = phone ? PROJECTS_PATH : isPending || conversationsPending ? null : homeTarget()
  useEffect(() => {
    // The router renders navigations in a transition: after a click elsewhere, this page stays
    // mounted while a lazy page loads, and redirecting then would undo the reader's click. The
    // browser's address has already moved; React's has not.
    if (target && window.location.pathname === location.pathname) navigate(target, { replace: true })
  }, [target, location.pathname, navigate])
  return null

  function homeTarget(): string {
    const remembered = user && projects && conversations
      ? lastContext(user.id, projects, conversations)
      : null
    if (remembered) return remembered

    const recent = conversations?.filter((entry) => !entry.archivedAt && (entry.projectId === null || projects?.some((project) => project.id === entry.projectId)))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (recent) return conversationPath(recent)

    const first = projects?.[0]
    if (first) return newConversationPath(first.id)

    return newConversationPath(null)
  }
}

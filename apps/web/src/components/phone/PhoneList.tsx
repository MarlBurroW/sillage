import type { ReactNode } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { usePhoneLayout } from '../../lib/viewport'
import { useNavModel } from '../nav/nav-model'

/**
 * A list with an address on a phone. Beside the page of a larger screen the same list stands all the
 * time: its address, from a link or a window that grew, then opens the place left in that space.
 */
export function PhoneList({ otherwise = '/', children }: {
  /** Where the address leads beside the page, for one that names no project. */
  otherwise?: string
  children: ReactNode
}) {
  return usePhoneLayout() ? children : <Beside otherwise={otherwise} />
}

function Beside({ otherwise }: { otherwise: string }) {
  const { projectId } = useParams()
  const { pathOf, projects, projectsPending, conversations } = useNavModel()
  // The place last left is known once the lists are.
  if (projectId && (projectsPending || !conversations)) return null
  // A project that is gone: the project page says so.
  if (projectId) return <Navigate to={projects?.some((project) => project.id === projectId) ? pathOf(`project:${projectId}`) : `/p/${projectId}`} replace />
  return <Navigate to={otherwise} replace />
}

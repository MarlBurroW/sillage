import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'

/** `path` is the place last left there, null while only the list of its sessions was looked at. */
type Visit = { projectId: string; path: string | null }

const PLACE = /^\/p\/([\w-]+)\/(board|c\/[\w-]+)$/
/** A phone's list of the project's sessions: one is in the project, at the place left there before. */
const LIST = /^\/p\/([\w-]+)\/sessions$/

function isVisit(entry: unknown): entry is Visit {
  const { projectId, path } = (entry ?? {}) as Partial<Visit>
  return typeof projectId === 'string' && (path === null || (typeof path === 'string' && PLACE.exec(path)?.[1] === projectId))
}

/** The visits once `pathname` is on screen, the project it is in first; the same ones when nothing changes. */
export function visited(visits: Visit[], pathname: string): Visit[] {
  const place = PLACE.exec(pathname)
  const projectId = place?.[1] ?? LIST.exec(pathname)?.[1]
  if (!projectId) return visits
  const path = place ? pathname : visits.find((entry) => entry.projectId === projectId)?.path ?? null
  if (visits[0]?.projectId === projectId && visits[0].path === path) return visits
  return [{ projectId, path }, ...visits.filter((entry) => entry.projectId !== projectId)].slice(0, 50)
}

/** Navigation history local to the account, never agent update history. */
export function useProjectVisits(userId: string) {
  const { pathname } = useLocation()
  const key = `sillage.projectVisits:${userId}`
  const [revision, setRevision] = useState(0)
  const visits = useMemo((): Visit[] => {
    void revision // Invalidate after local writes.
    try {
      const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      if (!Array.isArray(value)) return []
      return value.filter(isVisit)
    } catch { return [] }
  }, [key, revision])
  useEffect(() => {
    const next = visited(visits, pathname)
    if (!userId || next === visits) return
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setRevision((value) => value + 1)
    } catch { /* Navigation remains available without storage. */ }
  }, [key, pathname, userId, visits])
  return visits
}

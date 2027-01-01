import type { MachineActivity, MachineFollowed } from '@sillage/protocol'
import type { MachineLink } from './machines'
import { remoteLocation, remoteRoot, type RemoteLocation } from './remote-path'

/** Only the compound id is a wall key. The host id never reaches a local conversation hook. */
export type RemoteSession = MachineFollowed & {
  remote: RemoteLocation & { sessionId: string }
  path: string
  device: string
  project: MachineActivity['projects'][number] | null
  names: ReturnType<typeof referenceAgents>
  favorite: boolean
}

export interface RemoteSource {
  link: MachineLink
  catalog: MachineActivity
}

export function referenceAgents(row: MachineFollowed) {
  return row.customLabel ? [{ agent: row.agent, label: row.customLabel }] : undefined
}

export function remoteSessions({ link, catalog }: RemoteSource, rows: MachineFollowed[]): RemoteSession[] {
  const projects = new Map(catalog.projects.map(project => [project.id, project]))
  return rows.flatMap(row => {
    const project = row.projectId ? projects.get(row.projectId) : null
    if (project === undefined || (!project && !catalog.personal)) return []
    const path = remoteRoot(link.id, row.projectId) + '/c/' + row.id
    const location = remoteLocation(path)
    if (!location) return []
    const names = referenceAgents(row)
    return [{ ...row, device: link.name, project, names, remote: { ...location, sessionId: row.id },
      path, id: 'remote:' + path, favorite: !!row.marks?.favorite }]
  })
}

export function remoteState(session: RemoteSession, openId?: string) {
  const awaiting = session.status === 'awaiting_input'
  const running = !awaiting && (session.status === 'running' || session.background)
  const unread = session.id !== openId && !!session.marks?.unreadAt
  return { conversation: session, status: session.status, running, awaiting, unread }
}

/** A missing baseline means first load. After a network outage the last known
 * status and notable sequence distinguish a new request from one seen before. */
export function transitions(before: ReadonlyMap<string, Pick<RemoteSession, 'status' | 'marks' | 'statusChangedAt'>>, rows: RemoteSession[], openId?: string) {
  return rows.flatMap<{ row: RemoteSession; event: 'attention' | 'done' | 'problem' }>(row => {
    const previous = before.get(row.id)
    if (row.silent || row.id === openId) return []
    if (row.status === 'awaiting_input') {
      if (previous?.status === row.status && previous.statusChangedAt === row.statusChangedAt &&
          (!row.marks?.unreadAt || row.marks.unreadAt === previous.marks?.unreadAt)) return []
      return [{ row, event: 'attention' as const }]
    }
    if (row.status === previous?.status) return []
    if (previous && (previous.status === 'running' || previous.status === 'awaiting_input') && row.marks?.unreadAt &&
        row.marks.unreadAt !== previous.marks?.unreadAt && (row.status === 'idle' || row.status === 'error')) {
      return [{ row, event: row.status === 'idle' ? 'done' as const : 'problem' as const }]
    }
    return []
  })
}

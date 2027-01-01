/** A remote id is only meaningful with its link. Never pass it to local project routes or caches. */
export type RemoteSpace = `remote:${string}`
export interface RemoteLocation {
  root: string
  space: RemoteSpace
  linkId: string
  projectId: string | null
  sessionId?: string
  draft: boolean
}

export function remoteSessionKey(location: RemoteLocation | null) {
  return location?.sessionId ? location.space + '/c/' + location.sessionId : undefined
}

export function remoteSession(id: string | null) {
  const location = id?.startsWith('remote:') ? remoteLocation(id) : null
  return location?.sessionId && remoteSessionKey(location) === id ? location : null
}

export function remoteRoot(linkId: string, projectId: string | null): string {
  return `/machines/${linkId}/${projectId ? 'p/' + projectId : 'discussions'}`
}

export function remoteLocation(path: string | null): RemoteLocation | null {
  const match = /^(?:remote:)?(\/machines\/([\w-]+)\/(?:p\/([\w-]+)|discussions))(?:\/(?:c\/([\w-]+)|(new)))?\/?$/.exec(path ?? '')
  if (!match) return null
  const [, root, linkId, projectId, sessionId, draft] = match
  return { root: root!, space: `remote:${root}`, linkId: linkId!, projectId: projectId ?? null, sessionId, draft: !!draft }
}

import type { CheckedPathsDto, FileContentDto } from '@sillage/protocol'
import { api } from './api'
import { desktopFiles } from './native-open'
import { workspaceApiBase, type WorkspaceScope } from './workspace-scope'

/**
 * Read and write workspace files. Deliberately outside react-query: tab content edits in place, and
 * background cache replacement would overwrite user input. Tabs decide when to reread.
 */

export function checkPaths(scope: WorkspaceScope, paths: string[]): Promise<CheckedPathsDto> {
  return api.post(`${workspaceApiBase(scope)}/files/exist`, { paths, ...(desktopFiles() ? { desktop: true } : {}) })
}

export function readFile(scope: WorkspaceScope, path: string, signal?: AbortSignal): Promise<FileContentDto> {
  return api.get<FileContentDto>(
    `${workspaceApiBase(scope)}/file?path=${encodeURIComponent(path)}`,
    signal,
  )
}

/** Fingerprint only: cheap enough to ask each time the file's directory changes. Null when the file is gone. */
export function readFingerprint(scope: WorkspaceScope, path: string, signal?: AbortSignal): Promise<{ fingerprint: string | null }> {
  return api.get<{ fingerprint: string | null }>(
    `${workspaceApiBase(scope)}/file/fingerprint?path=${encodeURIComponent(path)}`,
    signal,
  )
}

/** Return the new fingerprint. `fingerprint: null` deliberately overwrites. */
export function writeFile(
  scope: WorkspaceScope,
  path: string,
  content: string,
  fingerprint: string | null,
): Promise<{ fingerprint: string }> {
  return api.put<{ fingerprint: string }>(`${workspaceApiBase(scope)}/file`, {
    path,
    content,
    fingerprint,
  })
}

/** A draft and the finished message can have identical Markdown but different bytes on disk. */
export interface ImageVersion { id: string; writing: boolean }

export function rawFileUrl(scope: WorkspaceScope, path: string, message?: ImageVersion): string {
  const version = message ? `&${message.writing ? 'draft' : 'message'}=${encodeURIComponent(message.id)}` : ''
  return `${workspaceApiBase(scope)}/file/raw?path=${encodeURIComponent(path)}${version}`
}

/** Stream directly to the browser, including files too large for the editor. */
export function downloadFile(scope: WorkspaceScope, path: string): void {
  startDownload(
    `${workspaceApiBase(scope)}/file/download?path=${encodeURIComponent(path)}`,
    path.split('/').pop() ?? path,
  )
}

/**
 * Directories and selections zipped server-side. One archive rather than one download per file:
 * browsers allow only one per gesture and request unexplained permission for extras. The server
 * determines the filename because only it knows the entries' common directory.
 */
export function downloadArchive(scope: WorkspaceScope, paths: string[]): void {
  const query = paths.map((path) => `path=${encodeURIComponent(path)}`).join('&')
  startDownload(`${workspaceApiBase(scope)}/entries/archive?${query}`, '')
}

export function startDownload(href: string, filename: string): void {
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = filename
  // An HTTP error must not replace the IDE and its drafts.
  anchor.target = '_blank'
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

import { useQuery } from '@tanstack/react-query'
import type { FsEntryDto } from '@sillage/protocol'
import { ApiRequestError } from '../../lib/api'
import { readDirectory } from '../../lib/fs'
import { useInstance } from '../../lib/instance'
import { matchFolders, fullPath, isAbsolutePath, splitPath } from '../../lib/typed-path'

/** Same reading as the folder window's, under the same key. A folder that is not there is an answer. */
function useFolder(path: string, showHidden: boolean, enabled: boolean) {
  return useQuery({
    queryKey: ['fs', path, showHidden],
    queryFn: () => readDirectory(path, showHidden),
    staleTime: 5_000,
    enabled,
    retry: false,
    // Going down one folder, the list changes once instead of going away in between.
    placeholderData: (previous) => previous,
  })
}

/** The folders a typed path could mean, and the one it does. */
export function useFolderSearch(text: string, enabled: boolean) {
  const { data: instance } = useInstance()
  const path = fullPath(text, instance?.homeDir)
  const { inside, start } = splitPath(path)
  const listing = useFolder(inside, start.startsWith('.'), enabled && isAbsolutePath(path))
  const read = listing.data && !listing.isError && !listing.isPlaceholderData ? listing.data : null
  const entries = listing.isError ? [] : listing.data?.entries ?? []
  const named = start ? entries.find((entry) => entry.name === start) : undefined
  return {
    path,
    /** The folder it names, once read: the one before the last separator, or an entry of it. */
    folder: read ? start ? named ?? null : { path: read.path, isGitRepo: read.isGitRepo } : null,
    /** Read, and it is not there. One listed only in part is left to the server to judge. */
    missing: Boolean(read && start && !named && !read.truncated),
    matches: matchFolders(entries, start),
    listed: enabled ? listing.data ?? null : null,
    error: listing.error instanceof ApiRequestError ? listing.error.message : null,
  }
}

/** The folder of that name, when it is there and holds something: nothing can be created over it. */
export function useFolderTaken(parent: string, name: string, enabled: boolean): FsEntryDto | null {
  const wanted = name.trim()
  // Its neighbours first: asked directly, every name that is free would be a request that fails.
  const around = useFolder(parent, true, enabled && isAbsolutePath(parent))
  const found = around.isPlaceholderData || around.isError ? undefined : around.data?.entries.find((entry) => entry.name === wanted)
  const inside = useFolder(found?.path ?? '', true, enabled && found !== undefined)
  return found && !inside.isPlaceholderData && inside.data?.empty === false ? found : null
}

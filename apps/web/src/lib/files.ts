import type { TreeSearchDto } from '@sillage/protocol'
import { useQuery } from '@tanstack/react-query'
import { keepPreviousSuggestions } from './suggestions'
import { api } from './api'

export interface MentionToken {
  query: string
  /** Position of the @ itself for replacing the whole token on selection. */
  start: number
  end: number
}

/**
 * Mention containing the cursor, or null. Require @ at a word start or email addresses and pasted
 * identifiers would open file suggestions mid-word.
 */
export function mentionAt(value: string, caret: number): MentionToken | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, caret))
  if (!match) return null
  const query = match[1] ?? ''
  return { query, start: caret - query.length - 1, end: caret }
}

export interface FileMatchDto {
  /** Working-directory-relative path as written after `@`. */
  path: string
  name: string
  /** Folders are mentioned as `@path/`; picking one with Tab lists what it holds. */
  isDirectory?: boolean
}

/** What a mention writes after `@`: folders end with a slash, as the CLIs write them. */
export const mentionPath = (file: FileMatchDto) => (file.isDirectory ? `${file.path}/` : file.path)

/**
 * Files and folders suggested for mentions. Key the query by project rather than conversation: composers
 * already complete mentions before a conversation exists.
 */
export function useFileSuggestions(
  projectId: string | null | undefined,
  worktreeId: string | null,
  query: string | null,
  conversationId?: string,
) {
  return useQuery({
    queryKey: ['files', projectId, conversationId, worktreeId, query],
    queryFn: async () => {
      if (!projectId && conversationId) {
        if ((query?.length ?? 0) < 2) return []
        const result = await api.get<TreeSearchDto>(`/api/conversations/${conversationId}/tree/search?for=mention&q=${encodeURIComponent(query ?? '')}`)
        return result.entries.map(entry => ({ path: entry.path, name: entry.name, isDirectory: entry.isDirectory }))
      }
      const params = new URLSearchParams({ q: query ?? '' })
      if (worktreeId) params.set('worktreeId', worktreeId)
      const result = await api.get<{ files: FileMatchDto[] }>(
        `/api/projects/${projectId}/files?${params}`,
      )
      return result.files
    },
    enabled: Boolean(projectId || conversationId) && query !== null,
    // File lists do not change every second: avoid rereading on every keystroke for a previously queried prefix.
    staleTime: 15_000,
    placeholderData: keepPreviousSuggestions<FileMatchDto[]>(['files', projectId, conversationId, worktreeId]),
  })
}

import { useQuery } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import type { CheckpointFileDto } from '@sillage/protocol'
import { api } from './api'
import { readFile } from './files-io'
import type { WorkspaceScope } from './workspace-scope'

/**
 * File text behind the code a thread cites: hover previews and in-thread excerpts read it here,
 * each deciding how to show it.
 */

export function splitLines(content: string): string[] {
  return content.split(/\r\n?|\n/)
}

/**
 * The file as it is now. Its own query key rather than the editor's: tabs read outside react-query,
 * and these views are read-only, so a short-lived cached copy is enough while the reader moves
 * between links.
 */
export function useCurrentFileText(scope: WorkspaceScope | null, path: string, enabled = true) {
  return useQuery({
    queryKey: ['file-excerpt', 'current', scope, path],
    queryFn: async () => (await readFile(scope!, path)).content,
    staleTime: 10_000,
    retry: false,
    enabled: enabled && scope !== null,
  })
}

/** The file at the end of a turn: immutable once captured, so never refetched. */
export function useTurnFileText(conversationId: string | null, key: string | null, path: string, enabled = true) {
  return useQuery({
    queryKey: ['file-excerpt', 'turn', conversationId, key, path],
    queryFn: async () =>
      (await api.get<CheckpointFileDto>(
        `/api/conversations/${conversationId}/checkpoints/${key}/file?path=${encodeURIComponent(path)}`,
      )).content,
    staleTime: Infinity,
    retry: false,
    enabled: enabled && conversationId !== null && key !== null,
  })
}

/**
 * Checkpoint of the turn a thread message belongs to, so the code it cites reads as it stood when
 * the turn ended. Null outside a turn (file previews, release notes, subagent threads).
 */
export interface MessageTurn {
  /** Null when the turn has no checkpoint: no git repository, or captures turned off. */
  key: string | null
  status: 'pending' | 'ready' | 'failed'
}

const turns = new Map<string, MessageTurn>()

/** One object per turn state, so a thread render does not re-render every excerpt for a new identity. */
export function messageTurn(key: string | null, status: MessageTurn['status']): MessageTurn {
  const id = `${key ?? ''}:${status}`
  let turn = turns.get(id)
  if (!turn) turns.set(id, turn = { key, status })
  return turn
}

export const MessageTurnContext = createContext<MessageTurn | null>(null)

export function useMessageTurn(): MessageTurn | null {
  return useContext(MessageTurnContext)
}

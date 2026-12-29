import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import type { AttachmentDto } from '@sillage/protocol'
import { api } from './api'
import { ask } from './ask'
import { uploadAttachment } from './attachments'
import { translate } from './i18n'
import { queryKeys } from './query-keys'

/** Files of one card on their way up, and what went wrong with the last ones given. */
interface Uploads { waiting: number; errors: readonly string[] }
const NONE: Uploads = { waiting: 0, errors: [] }

/**
 * One file at a time, whatever the card: several videos at once would exhaust the server's memory.
 * What is given meanwhile waits for its turn, and all of it goes on when the card is no longer shown.
 */
export function createUploadLine() {
  const uploads = new Map<string, Uploads>()
  const listeners = new Set<() => void>()
  let line: Promise<void> = Promise.resolve()
  const change = (cardId: string, next: Uploads) => {
    if (next.waiting === 0 && next.errors.length === 0) uploads.delete(cardId)
    else uploads.set(cardId, next)
    for (const listener of listeners) listener()
  }
  const of = (cardId: string) => uploads.get(cardId) ?? NONE
  return {
    of,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    /** Settles once the last of these files is up, or refused. */
    add: (cardId: string, files: readonly File[], send: (file: File) => Promise<unknown>): Promise<void> => {
      if (files.length === 0) return line
      const { waiting, errors } = of(cardId)
      // Given while others are on their way, these belong to the same go: what failed in it stays said.
      change(cardId, { waiting: waiting + files.length, errors: waiting === 0 ? [] : errors })
      for (const file of files) {
        line = line.then(async () => {
          let failed: string[] = []
          try { await send(file) } catch (error) { failed = [`${file.name} : ${error instanceof Error ? error.message : translate('board.files.error')}`] }
          const now = of(cardId)
          change(cardId, { waiting: now.waiting - 1, errors: [...now.errors, ...failed] })
        })
      }
      return line
    },
  }
}

const line = createUploadLine()

/** The files joined to a card, and what goes wrong with each on the way up. */
export function useCardFiles(cardId: string, projectId: string) {
  const client = useQueryClient()
  const endpoint = `/api/cards/${cardId}/attachments`
  const key = ['card-attachments', cardId]
  const files = useQuery({ queryKey: key, queryFn: () => api.get<AttachmentDto[]>(endpoint) })
  const refresh = async () => {
    await Promise.all([client.invalidateQueries({ queryKey: key }), client.invalidateQueries({ queryKey: queryKeys.cards.ofProject(projectId) })])
  }
  const { waiting, errors } = useSyncExternalStore(line.subscribe, () => line.of(cardId), () => NONE)
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`${endpoint}/${id}`), onSuccess: refresh })
  return {
    files, errors, remove,
    /** How many are still on their way. */
    waiting,
    uploading: waiting > 0,
    add: (selected: File[]) => void line.add(cardId, selected, (file) => uploadAttachment(file, endpoint)).then(refresh),
    askRemove: async (file: AttachmentDto) => {
      if (await ask({ title: translate('board.files.removeConfirm', { name: file.filename }), body: translate('board.files.removeConfirm.body'), confirmLabel: translate('board.files.removeConfirm.action') })) remove.mutate(file.id)
    },
  }
}

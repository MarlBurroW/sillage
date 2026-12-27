import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { AttachmentDto } from '@sillage/protocol'
import { api } from './api'
import { ask } from './ask'
import { uploadAttachment } from './attachments'
import { translate } from './i18n'
import { queryKeys } from './query-keys'

/** The files joined to a card, and what goes wrong with each on the way up. */
export function useCardFiles(cardId: string, projectId: string) {
  const client = useQueryClient()
  const [errors, setErrors] = useState<string[]>([])
  const endpoint = `/api/cards/${cardId}/attachments`
  const key = ['card-attachments', cardId]
  const files = useQuery({ queryKey: key, queryFn: () => api.get<AttachmentDto[]>(endpoint) })
  const refresh = async () => {
    await Promise.all([client.invalidateQueries({ queryKey: key }), client.invalidateQueries({ queryKey: queryKeys.cards.ofProject(projectId) })])
  }
  const upload = useMutation({
    mutationFn: async (selected: File[]) => {
      const failed: string[] = []
      // Sequential uploads prevent multiple videos exhausting server memory.
      for (const file of selected) {
        try { await uploadAttachment(file, endpoint) }
        catch (error) { failed.push(`${file.name} : ${error instanceof Error ? error.message : translate('board.files.error')}`) }
      }
      setErrors(failed)
    },
    onSettled: refresh,
  })
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`${endpoint}/${id}`), onSuccess: refresh })
  return {
    files, errors, remove,
    uploading: upload.isPending,
    add: (selected: File[]) => {
      if (!selected.length || upload.isPending) return
      setErrors([])
      upload.mutate(selected)
    },
    askRemove: async (file: AttachmentDto) => {
      if (await ask({ title: translate('board.files.removeConfirm', { name: file.filename }), body: translate('board.files.removeConfirm.body'), confirmLabel: translate('board.files.removeConfirm.action') })) remove.mutate(file.id)
    },
  }
}

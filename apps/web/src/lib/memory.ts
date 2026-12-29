import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MemoryFileDto, MemoryMode, ProjectMemoryDto, PersonalMemoryDto } from '@sillage/protocol'
import { api } from './api'
import { useCarriedState } from './carried-state'
import { queryKeys } from './query-keys'
import { hasWords, typedWords } from './typed-words'

/** Reread on every opening: agents write without using the UI. */
const memoryKey = (projectId: string | null) => ['memory', projectId]

export function useProjectMemory(projectId: string | null) {
  return useQuery({
    queryKey: memoryKey(projectId),
    queryFn: () => api.get<ProjectMemoryDto & Partial<Pick<PersonalMemoryDto, 'changes'>>>(projectId ? `/api/projects/${projectId}/memory` : '/api/me/memory'),
  })
}

/** Project memory location, applied at the next runner launch. */
export function useSetMemoryMode(projectId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (memoryMode: MemoryMode) => api.patch<{ ok: true }>(`/api/projects/${projectId}`, { memoryMode }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: memoryKey(projectId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects.root() })
    },
  })
}

export function useWriteMemoryFile(projectId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ file, content }: { file: string; content: string }) =>
      api.put<void>(`${projectId ? `/api/projects/${projectId}` : '/api/me'}/memory/${encodeURIComponent(file)}`, { content }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: memoryKey(projectId) }),
  })
}

export function useDeleteMemoryFile(projectId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (file: string) =>
      api.delete<void>(`${projectId ? `/api/projects/${projectId}` : '/api/me'}/memory/${encodeURIComponent(file)}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: memoryKey(projectId) }),
  })
}

/** The header agents give a note, which reads as a title once drawn as Markdown, and its text. */
export function memoryParts(content: string): { header: string; body: string } {
  const [whole = '', header = ''] = /^---\n([\s\S]*?)\n---/.exec(content) ?? []
  return { header, body: content.slice(whole.length).trim() }
}

/** Note description read from its header, explaining its subject. */
export function memoryDescription(content: string): string | null {
  const line = memoryParts(content).header.split('\n').find((candidate) => candidate.startsWith('description:'))
  return line ? line.slice('description:'.length).trim().replace(/^["']|["']$/g, '') : null
}

/** What a note is about: its description, else its first words. One written by hand rarely has a header. */
export function memorySummary(content: string): string | null {
  const said = memoryDescription(content)
  if (said) return said
  return memoryParts(content).body.split('\n').map((line) => line.trim()).find((line) => line && !line.startsWith('#')) ?? null
}

/** The file a name becomes: « Voyages d’été » is `Voyages-d-ete.md`. Null as long as nothing of it can be one. */
export function noteFile(name: string): string | null {
  const plain = name.trim().replace(/\.md$/i, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const base = plain.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[^a-zA-Z0-9]+|-+$/g, '').slice(0, 120)
  return base ? `${base}.md` : null
}

/** What differs between two versions of a note, without the lines they share before and after it. */
export function changedLines(before: string | null, after: string | null): { before: string | null; after: string | null } {
  if (before === null || after === null) return { before: before?.trim() || null, after: after?.trim() || null }
  const [was, now] = [before.split('\n'), after.split('\n')]
  let head = 0
  while (head < Math.min(was.length, now.length) && was[head] === now[head]) head += 1
  let tail = 0
  while (tail < Math.min(was.length, now.length) - head && was.at(-1 - tail) === now.at(-1 - tail)) tail += 1
  const part = (lines: string[]) => lines.slice(head, lines.length - tail).join('\n').trim() || null
  return { before: part(was), after: part(now) }
}

/** The notes that hold the words looked for, in their name or their text. */
export function useMemoryBrowser(files: MemoryFileDto[] = []) {
  const [query, search] = useCarriedState('memory.query', '')
  const found = useMemo(() => {
    const words = typedWords(query)
    return files.filter((file) => hasWords(words, file.file, file.content))
  }, [files, query])
  return { query, search, count: found.length, files: found }
}

/**
 * The note open, and what is being written in each. On a phone a draft stays until it is saved, and
 * its row says so; the window of larger screens asks before it lets go of one.
 */
export function useOpenNote(projectId: string | null) {
  const [open, setOpen] = useCarriedState<string | null>(`memory.open:${projectId ?? 'personal'}`, null)
  const [drafts, setDrafts] = useCarriedState<Record<string, string | null>>(`memory.drafts:${projectId ?? 'personal'}`, {})
  return {
    open, setOpen, drafts,
    setDraft: (file: string, draft: string | null) => setDrafts((all) => ({ ...all, [file]: draft })),
    /** Written, unless more was typed meanwhile. */
    saved: (file: string, content: string) => setDrafts((all) => all[file] === content ? { ...all, [file]: null } : all),
  }
}

/** A new note, in whichever window asks for it. */
export const useNoteDraft = (projectId: string | null) => useCarriedState(`memory.note:${projectId ?? 'personal'}`, { name: '', text: '' })

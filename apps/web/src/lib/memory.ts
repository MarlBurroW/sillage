import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MemoryFileDto, MemoryMode, ProjectMemoryDto, PersonalMemoryDto } from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'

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

/** Bound list height without hiding search matches in notes outside the current page. */
export function useMemoryBrowser(files: MemoryFileDto[] = [], perPage = 12) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const matches = useMemo(() => {
    const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    const needle = normalize(query.trim())
    return needle ? files.filter((file) => normalize(`${file.file}\n${file.content}`).includes(needle)) : files
  }, [files, query])
  const pages = Math.max(1, Math.ceil(matches.length / perPage))
  const current = Math.min(page, pages - 1)
  return {
    query,
    search: (value: string) => { setQuery(value); setPage(0) },
    page: current,
    pages,
    setPage,
    count: matches.length,
    files: perPage === Infinity ? matches : matches.slice(current * perPage, (current + 1) * perPage),
  }
}

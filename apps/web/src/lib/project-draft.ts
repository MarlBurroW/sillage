import type { ProjectDto, ProjectVisibility } from '@sillage/protocol'
import { useEffect, useState } from 'react'
import { ApiRequestError } from './api'
import { useUpdateProject } from './projects'

interface ProjectDraft {
  name: string
  workspacePath: string
  visibility: ProjectVisibility
}

/**
 * What is typed in a project's settings and saved together. The page keeps it, over its tabs and both
 * its layouts: going to another tab, or making the window narrow, loses nothing of it.
 */
export function useProjectDraft(project: ProjectDto) {
  const { id, name, workspacePath, visibility } = project
  const [draft, setDraft] = useState<ProjectDraft>({ name, workspacePath, visibility })
  const update = useUpdateProject()

  // What the server has replaces what is typed once it changes there, or after a save.
  useEffect(() => { setDraft({ name, workspacePath, visibility }) }, [name, workspacePath, visibility])

  const pathChanged = draft.workspacePath !== workspacePath
  return {
    draft,
    set: (change: Partial<ProjectDraft>) => setDraft((current) => ({ ...current, ...change })),
    dirty: draft.name !== name || pathChanged || draft.visibility !== visibility,
    pathChanged,
    invalid: !draft.name.trim(),
    busy: update.isPending,
    error: update.error instanceof ApiRequestError ? update.error.message : null,
    save: () => update.mutate({ id, ...draft, name: draft.name.trim() }),
    reset: () => { update.reset(); setDraft({ name, workspacePath, visibility }) },
  }
}

export type ProjectDraftState = ReturnType<typeof useProjectDraft>

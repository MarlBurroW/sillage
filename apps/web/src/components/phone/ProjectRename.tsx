import type { ProjectDto } from '@sillage/protocol'
import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useUpdateProject } from '../../lib/projects'
import { Button, inputClass } from '../ui'
import * as Sheet from '../ui/Sheet'

/** A computer renames a project where its name stands; under a mark of the phone there is no room to type. */
export function ProjectRename({ project, open, onOpenChange }: { project: ProjectDto; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content initialFocus="field"><Fields project={project} onDone={() => onOpenChange(false)} /></Sheet.Content>
    </Sheet.Root>
  )
}

function Fields({ project, onDone }: { project: ProjectDto; onDone: () => void }) {
  const t = useTranslate()
  const update = useUpdateProject()
  const [name, setName] = useState(project.name)
  return (
    <form onSubmit={(event) => {
      event.preventDefault()
      const next = name.trim()
      if (next && next !== project.name) update.mutate({ id: project.id, name: next })
      onDone()
    }}>
      <Sheet.Header title={t('shell.rename')} />
      <Sheet.Body>
        <input autoFocus onFocus={(event) => event.currentTarget.select()} value={name} onChange={(event) => setName(event.target.value)}
          aria-label={t('phoneNav.projects.name')} enterKeyHint="done" autoCapitalize="words" autoComplete="off" className={`${inputClass} w-full`} />
      </Sheet.Body>
      <Sheet.Footer><Button type="submit" disabled={!name.trim()}>{t('common.save')}</Button></Sheet.Footer>
    </form>
  )
}

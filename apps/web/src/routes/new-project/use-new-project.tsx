import { FolderOpen, FolderPlus, GitBranch, Sparkles, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { isProjectSource, type ProjectSource } from '../../lib/new-project'
import { useWelcomeProfile } from '../../lib/welcome'

const ICONS: Record<ProjectSource, LucideIcon> = {
  new: FolderPlus,
  existing: FolderOpen,
  clone: GitBranch,
  // Safe trial: a small repository written by Sillage itself.
  sample: Sparkles,
}

/** Where the project comes from, and how much of it is asked: what both layouts share. */
export function useNewProject() {
  const t = useTranslate()
  // Common case first: a new project needs only a name. A link may open another source directly,
  // as the welcome conversation's recap does for the sample project.
  const [params] = useSearchParams()
  const requested = params.get('mode')
  const [source, setSource] = useState<ProjectSource>(isProjectSource(requested) ? requested : 'new')
  // Someone who said they are not technical gets a name and a button, the rest behind « More options »;
  // the sample project, a code repository, is not offered to them.
  const novice = useWelcomeProfile() === 'nonTechnical'
  const [opened, setOpened] = useState(false)
  // Carried over when "New folder" spots that its parent is already the project to add.
  const [draft, setDraft] = useState({ name: '', path: '' })
  const sources = (['new', 'existing', 'clone', 'sample'] as const)
    .filter((value) => !novice || value !== 'sample' || source === 'sample')
    .map((value) => ({ value, label: t(`projects.create.mode.${value}`), hint: t(`projects.create.mode.${value}.hint`), Icon: ICONS[value] }))
  return {
    source,
    setSource,
    sources,
    full: !novice || opened || source !== 'new',
    open: () => setOpened(true),
    draft,
    useExisting: (next: { name: string; path: string }) => {
      setDraft(next)
      setSource('existing')
    },
  }
}
export type NewProject = ReturnType<typeof useNewProject>

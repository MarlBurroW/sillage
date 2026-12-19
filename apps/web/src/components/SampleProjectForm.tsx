import { useQueryClient } from '@tanstack/react-query'
import { Globe, Lock, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { newConversationPath, type ProjectDto } from '@sillage/protocol'
import { ApiRequestError, api } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { useCapability } from '../lib/instance'
import { useProjectsDirSuggestion } from '../lib/projects-dir'
import { NewProjectFolders } from './ProjectFolders'
import { PathField } from './PathField'
import { Banner, Button, Select, type SelectOption } from './ui'
import { queryKeys } from '../lib/query-keys'

/**
 * Trial project: Sillage writes a small repository with intentionally failing tests and creates a
 * project; users choose only location, proposed as for any new project (`useProjectsDirSuggestion`).
 */
export function SampleProjectForm() {
  const t = useTranslate()
  const sharedProjects = useCapability('sharedProjects')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const suggestion = useProjectsDirSuggestion()
  const [parentDir, setParentDir] = useState('')
  const [folderPaths, setFolderPaths] = useState<string[]>([])
  const [visibility, setVisibility] = useState<'private' | 'shared'>('private')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (suggestion) setParentDir((current) => current || suggestion)
  }, [suggestion])

  const visibilityOptions: SelectOption<'private' | 'shared'>[] = [
    { value: 'private', label: t('project.visibility.private'), icon: <Lock size={15} />, hint: t('project.visibility.private.hint') },
    { value: 'shared', label: t('project.visibility.shared'), icon: <Globe size={15} />, hint: t('project.visibility.shared.hint') },
  ]

  const create = async () => {
    setPending(true)
    setError(null)
    try {
      const project = await api.post<ProjectDto>('/api/projects/sample', { parentDir, folderPaths, visibility })
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.root() })
      navigate(newConversationPath(project.id))
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : String(err))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-soft">{t('projects.create.sample.explain')}</p>
      <PathField
        label={t('projects.create.parentDir')}
        value={parentDir}
        onChange={setParentDir}
        placeholder={t('projects.create.parentDir.placeholder')}
        hint={t('projects.create.sample.parentDir.hint')}
        required
      />
      <NewProjectFolders paths={folderPaths} onChange={setFolderPaths} initialPath={parentDir} />
      {sharedProjects ? (
        <Select label={t('project.settings.visibility')} value={visibility} onChange={setVisibility} options={visibilityOptions} />
      ) : null}
      {error ? <Banner>{error}</Banner> : null}
      <Button className="self-start" disabled={pending || !parentDir} onClick={create} icon={<Sparkles size={15} />}>
        {pending ? t('projects.create.pending') : t('projects.create.sample.create')}
      </Button>
    </div>
  )
}

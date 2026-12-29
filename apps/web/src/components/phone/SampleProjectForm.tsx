import { Sparkles } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { useCapability } from '../../lib/instance'
import { useParentFolder, useProjectChoices, useSampleProject } from '../../lib/new-project'
import { useProjectsDirSuggestion } from '../../lib/projects-dir'
import { useVisibilityOptions } from './visibility-options'
import { NewProjectFolders } from '../ProjectFolders'
import { PathField } from '../PathField'
import { Banner, Button, Select } from '../ui'

/**
 * Trial project: Sillage writes a small repository with intentionally failing tests and creates a
 * project; users choose only location, proposed as for any new project (`useProjectsDirSuggestion`).
 */
export function SampleProjectForm() {
  const t = useTranslate()
  const sharedProjects = useCapability('sharedProjects')
  const [parentDir, setParentDir] = useParentFolder('sample', useProjectsDirSuggestion())
  const choices = useProjectChoices('sample')
  const sample = useSampleProject({ parentDir, choices })

  const visibilityOptions = useVisibilityOptions()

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
      <NewProjectFolders paths={choices.folderPaths} onChange={choices.setFolderPaths} initialPath={parentDir} />
      {sharedProjects ? (
        <Select label={t('project.settings.visibility')} value={choices.visibility} onChange={choices.setVisibility} options={visibilityOptions} />
      ) : null}
      {sample.error ? <Banner>{sample.error}</Banner> : null}
      <Button className="self-start" disabled={sample.pending || !parentDir} onClick={sample.submit} icon={<Sparkles size={15} />}>
        {sample.pending ? t('projects.create.pending') : t('projects.create.sample.create')}
      </Button>
    </div>
  )
}

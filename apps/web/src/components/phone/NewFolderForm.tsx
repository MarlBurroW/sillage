import { FolderOpen } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { homeRelativePath } from '../../lib/home-path'
import { useTranslate } from '../../lib/i18n'
import { useCapability, useInstance } from '../../lib/instance'
import { useNewFolderProject, useParentFolder, useProjectChoices } from '../../lib/new-project'
import type { CreateProjectInput } from '../../lib/projects'
import { useProjectsDirSuggestion } from '../../lib/projects-dir'
import { useVisibilityOptions } from './visibility-options'
import { InstructionsModeSelect } from '../instructions/mode-choice'
import { PathField } from '../PathField'
import { NewProjectFolders } from '../ProjectFolders'
import { Banner, Button, Field, Select } from '../ui'

/**
 * Shortcut: enter a name and derive the directory.
 *
 * Directory name follows project name until manually edited; parent directory comes from the
 * last creation, else `projects` in the home folder (`useProjectsDirSuggestion`). The common case
 * therefore requires only one field, and the simple form shows only that one.
 */
export function NewFolderForm({ onCreate, onUseExisting, simple = false, onMore, children, sharedNotice, pending = false, error: externalError }: {
  onCreate?: (input: CreateProjectInput) => void
  /** Only the name and the button, the folder proposed; `onMore` opens the whole form. */
  simple?: boolean
  onMore?: () => void
  /** Offered when the parent is itself a project: register it instead of nesting a new folder. */
  onUseExisting?: (draft: { name: string; path: string }) => void
  children?: ReactNode
  sharedNotice?: ReactNode
  pending?: boolean
  error?: string
} = {}) {
  const t = useTranslate()
  const sharedProjects = useCapability('sharedProjects')
  const { data: instance } = useInstance()
  const visibilityOptions = useVisibilityOptions()
  const [parentDir, setParentDir] = useParentFolder('new', useProjectsDirSuggestion())
  const choices = useProjectChoices('new')
  const folder = useNewFolderProject({ parentDir, choices, onCreate })
  const { name, directory, parent, preview, nested, applyName } = folder

  const submit = (event: FormEvent) => {
    event.preventDefault()
    folder.submit()
  }

  const nestedBanner = nested ? (
    <Banner tone="caution">
      <span className="flex flex-col items-start gap-2">
        <span>{t(`projects.create.nested.${nested}`, { parent: folder.parentName })}</span>
        {onUseExisting ? (
          <Button
            type="button"
            variant="secondary"
            icon={<FolderOpen size={15} />}
            onClick={() => onUseExisting({ name: name.trim(), path: parent })}
          >
            {t('projects.create.nested.useExisting')}
          </Button>
        ) : null}
      </span>
    </Banner>
  ) : null
  const failure = externalError || folder.error ? <Banner>{externalError ?? folder.error}</Banner> : null
  const busy = pending || folder.pending

  if (simple) {
    return (
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field
          label={t('projects.create.name')}
          value={name}
          onChange={(event) => applyName(event.target.value)}
          placeholder={t('projects.create.name.placeholder')}
          hint={parent ? t('projects.create.simple.where', { path: homeRelativePath(parent, instance?.homeDir) }) : undefined}
          required
          autoCorrect="off"
        />
        {nestedBanner}
        {failure}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy || !parent}>
            {folder.pending ? t('projects.create.pending') : t('projects.create.submit')}
          </Button>
          {onMore ? <Button type="button" variant="ghost" onClick={onMore} data-project-more>{t('projects.create.more')}</Button> : null}
        </div>
      </form>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field
        label={t('projects.create.name')}
        value={name}
        onChange={(event) => applyName(event.target.value)}
        placeholder={t('projects.create.name.placeholder')}
        required
        autoCorrect="off"
      />
      <PathField
        label={t('projects.create.parentDir')}
        value={parentDir}
        onChange={setParentDir}
        placeholder={t('projects.create.parentDir.placeholder')}
        hint={t('projects.create.parentDir.hint')}
        required
      />
      <Field
        label={t('projects.create.directory')}
        kind="code"
        value={directory}
        onChange={(event) => folder.setDirectory(event.target.value)}
        hint={t('projects.create.directory.hint')}
        required
      />
      {nestedBanner}
      <NewProjectFolders paths={choices.folderPaths} onChange={choices.setFolderPaths} initialPath={parentDir} />
      {sharedProjects ? (
        <Select
          label={t('project.settings.visibility')}
          value={choices.visibility}
          onChange={choices.setVisibility}
          options={visibilityOptions}
        />
      ) : null}
      {choices.visibility === 'shared' && sharedNotice}
      <InstructionsModeSelect value={choices.instructionsMode} onChange={choices.setInstructionsMode} />
      {children}
      {preview ? (
        <p className="flex flex-col gap-1 rounded-md border border-line bg-surface-high px-3 py-2 text-sm text-ink-soft">
          {t('projects.create.preview.label')}
          <span className="break-all font-mono text-ink">{preview}</span>
        </p>
      ) : null}
      {failure}
      <Button type="submit" disabled={busy} className="self-start">
        {folder.pending ? t('projects.create.pending') : t('projects.create.submit')}
      </Button>
    </form>
  )
}

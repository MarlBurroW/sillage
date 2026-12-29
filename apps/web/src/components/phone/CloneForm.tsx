import { GitBranch } from 'lucide-react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { translateError, useTranslate } from '../../lib/i18n'
import { useCloneProject, useParentFolder, useProjectChoices } from '../../lib/new-project'
import { InstructionsModeSelect } from '../instructions/mode-choice'
import { useUserSettings } from '../../lib/user-settings'
import { useVisibilityOptions } from './visibility-options'
import { NewProjectFolders } from '../ProjectFolders'
import { PathField } from '../PathField'
import { useCapability } from '../../lib/instance'
import { RepoCombobox } from './RepoCombobox'
import { Banner, Button, Field, Select } from '../ui'

export function CloneForm() {
  const t = useTranslate()
  const sharedProjects = useCapability('sharedProjects')
  const { data: settings } = useUserSettings()
  // The same parent directory as newly created projects.
  const [parentDir, setParentDir] = useParentFolder('clone', settings?.projectsDir)
  const choices = useProjectChoices('clone')
  const clone = useCloneProject({ parentDir, choices })
  const { url, name, setName, directory, setDirectory, applyUrl, applyRepo, hasGitHub, targetHost, missingCredential, job } = clone

  const visibilityOptions = useVisibilityOptions()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    clone.submit()
  }

  if (job?.status === 'done' && job.projectId) {
    return (
      <Banner tone="info">
        {t('clone.done', { name })}{' '}
        <Link to={`/p/${job.projectId}`} className="underline">
          {t('clone.done.open')}
        </Link>
      </Banner>
    )
  }

  if (job?.status === 'running') {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-sm text-ink-soft">
          <span className="flex items-center gap-2">
            <GitBranch size={15} className="text-ink-faint" />
            {job.phase || t('clone.phase.starting')}
          </span>
          {job.percent === null ? null : <span className="font-mono text-xs">{job.percent} %</span>}
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-sunken">
          <div
            className="h-full bg-accent transition-[width]"
            // Without percentages Git is in an unmeasured phase: a zero bar would misleadingly imply no activity.
            style={{ width: `${job.percent ?? 5}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {missingCredential ? (
        <Banner tone="info">
          {targetHost
            ? t('clone.private.notice.host', { host: targetHost })
            : t('clone.private.notice')}{' '}
          <Link to="/settings/git" className="underline">
            {t('clone.private.link')}
          </Link>
        </Banner>
      ) : null}

      <RepoCombobox
        value={url}
        onChange={applyUrl}
        onPick={applyRepo}
        hasCredential={hasGitHub}
        hint={hasGitHub ? t('clone.repo.hint') : t('clone.repo.hint.noCredential')}
      />
      <Field
        label={t('projects.create.name')}
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={t('projects.create.name.placeholder')}
        required
        autoCorrect="off"
      />
      <PathField
        label={t('clone.parentDir')}
        value={parentDir}
        onChange={setParentDir}
        placeholder={t('clone.parentDir.placeholder')}
        hint={t('clone.parentDir.hint')}
        required
      />
      <Field
        label={t('clone.directory')}
        kind="code"
        value={directory}
        onChange={(event) => setDirectory(event.target.value)}
        hint={t('clone.directory.hint')}
        required
      />
      <NewProjectFolders paths={choices.folderPaths} onChange={choices.setFolderPaths} initialPath={parentDir} />
      {sharedProjects ? (
        <Select
          label={t('project.settings.visibility')}
          value={choices.visibility}
          onChange={choices.setVisibility}
          options={visibilityOptions}
        />
      ) : null}
      <InstructionsModeSelect value={choices.instructionsMode} onChange={choices.setInstructionsMode} />

      {job?.error ? (
        <Banner>
          {translateError(job.error.code, job.error.message)}{' '}
          {/*
           * Authentication is the only failure fixable one click away: link directly instead of
           * making users search settings.
           */}
          {job.error.code === 'clone_auth_failed' ? (
            <Link to="/settings/git" className="underline">
              {t('clone.private.link')}
            </Link>
          ) : null}
        </Banner>
      ) : null}
      {clone.error ? <Banner>{clone.error}</Banner> : null}

      <Button type="submit" disabled={clone.pending} className="self-start">
        {clone.pending ? t('clone.pending') : t('clone.submit')}
      </Button>
    </form>
  )
}

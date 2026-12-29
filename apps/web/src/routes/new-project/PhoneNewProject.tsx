import { useState, type FormEvent } from 'react'
import { CloneForm } from '../../components/phone/CloneForm'
import { InstructionsModeSelect } from '../../components/instructions/mode-choice'
import { NewFolderForm } from '../../components/phone/NewFolderForm'
import { PathField } from '../../components/PathField'
import { PhoneScreen } from '../../components/phone/PhoneScreen'
import { NewProjectFolders } from '../../components/ProjectFolders'
import { SampleProjectForm } from '../../components/phone/SampleProjectForm'
import { Banner, Button, Card, CardBody, ChoiceList, Field, Select } from '../../components/ui'
import { useTranslate } from '../../lib/i18n'
import { useCapability } from '../../lib/instance'
import { useExistingFolderProject, useProjectChoices } from '../../lib/new-project'
import { useVisibilityOptions } from '../../components/phone/visibility-options'
import type { NewProject } from './use-new-project'

/** A form for each source, one at a time. */
export function PhoneNewProject({ page: { source, sources, setSource, full, open, draft, useExisting } }: { page: NewProject }) {
  const t = useTranslate()
  return (
    <PhoneScreen title={t('projects.create.title')} info={full ? t('projects.create.description') : undefined} contentClassName="flex flex-col gap-4 px-3 pt-2 pb-4">
      {full ? <ChoiceList label={t('projects.create.mode')} value={source} options={sources.map(({ Icon, ...choice }) => ({ ...choice, icon: <Icon size={15} /> }))} onChange={setSource} /> : null}
      <Card>
        <CardBody className="flex flex-col gap-4">
          {source === 'clone' ? <CloneForm /> : null}
          {/* One place whether the choice shows or not: the name typed survives « More options ». */}
          {source === 'new' ? <NewFolderForm onUseExisting={useExisting} simple={!full} onMore={open} /> : null}
          {source === 'existing' ? <ExistingFolderForm initialName={draft.name} initialPath={draft.path} /> : null}
          {source === 'sample' ? <SampleProjectForm /> : null}
        </CardBody>
      </Card>
    </PhoneScreen>
  )
}

/** An existing directory anywhere on the machine: nothing is created. */
function ExistingFolderForm({ initialName = '', initialPath = '' }: { initialName?: string; initialPath?: string }) {
  const t = useTranslate()
  const sharedProjects = useCapability('sharedProjects')
  const visibilityOptions = useVisibilityOptions()
  const [name, setName] = useState(initialName)
  const [workspacePath, setWorkspacePath] = useState(initialPath)
  const choices = useProjectChoices('existing')
  const folder = useExistingFolderProject(choices)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    folder.submit(name, workspacePath)
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field
        label={t('projects.create.name')}
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder={t('projects.create.name.placeholder')}
        required
        autoCorrect="off"
      />
      <PathField
        label={t('projects.create.workspacePath')}
        value={workspacePath}
        onChange={setWorkspacePath}
        placeholder={t('projects.create.workspacePath.placeholder')}
        hint={t('projects.create.workspacePath.hint')}
        required
      />
      <NewProjectFolders paths={choices.folderPaths} onChange={choices.setFolderPaths} initialPath={workspacePath} />
      {sharedProjects ? (
        <Select
          label={t('project.settings.visibility')}
          value={choices.visibility}
          onChange={choices.setVisibility}
          options={visibilityOptions}
        />
      ) : null}
      <InstructionsModeSelect value={choices.instructionsMode} onChange={choices.setInstructionsMode} />
      {folder.error ? <Banner>{folder.error}</Banner> : null}
      <Button type="submit" disabled={folder.pending} className="self-start">
        {folder.pending ? t('projects.create.pending') : t('projects.create.submit')}
      </Button>
    </form>
  )
}
